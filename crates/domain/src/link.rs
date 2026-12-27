use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use url::Url;
use utoipa::ToSchema;

use crate::{DomainError, LinkId, PatchField, SpotId};

pub const MAX_LABELS: usize = 20;
pub const MAX_LABEL_LEN: usize = 40;
pub const MAX_LINK_TITLE_LEN: usize = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LinkKind {
    Wikiloc,
    GoogleMaps,
    Tiktok,
    Instagram,
    Web,
}

impl LinkKind {
    pub fn infer_from_url(url: &Url) -> Self {
        let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
        let path = url.path().to_ascii_lowercase();

        if host == "wikiloc.com" || host.ends_with(".wikiloc.com") || host == "loc.wiki" {
            return Self::Wikiloc;
        }
        if host == "maps.app.goo.gl"
            || (host == "goo.gl" && path.starts_with("/maps"))
            || is_google_maps_host(&host, &path)
        {
            return Self::GoogleMaps;
        }
        if host == "tiktok.com" || host.ends_with(".tiktok.com") {
            return Self::Tiktok;
        }
        if host == "instagram.com" || host.ends_with(".instagram.com") {
            return Self::Instagram;
        }
        Self::Web
    }
}

fn is_google_maps_host(host: &str, path: &str) -> bool {
    let Some(rest) = host
        .strip_prefix("maps.google.")
        .or_else(|| host.strip_prefix("www.google."))
        .or_else(|| host.strip_prefix("google."))
    else {
        return false;
    };
    if !is_known_google_tld(rest) {
        return false;
    }
    host.starts_with("maps.google.") || path.starts_with("/maps")
}

pub fn is_known_google_tld(tld: &str) -> bool {
    matches!(
        tld,
        "com"
            | "es"
            | "fr"
            | "de"
            | "it"
            | "ch"
            | "at"
            | "pt"
            | "nl"
            | "be"
            | "co.uk"
            | "ie"
            | "pl"
            | "cz"
            | "se"
            | "no"
            | "fi"
            | "dk"
            | "gr"
            | "ca"
            | "com.au"
            | "co.nz"
            | "co.jp"
            | "com.mx"
            | "com.ar"
            | "com.br"
            | "cl"
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpotUrl {
    raw: String,
    parsed: Url,
}

impl SpotUrl {
    pub fn parse(input: &str) -> Result<Self, DomainError> {
        let trimmed = input.trim();
        let parsed = Url::parse(trimmed)
            .map_err(|_| DomainError::Validation(format!("invalid URL '{trimmed}'")))?;

        match parsed.scheme() {
            "http" | "https" => {}
            other => {
                return Err(DomainError::Validation(format!(
                    "unsupported URL scheme '{other}', only http and https are allowed"
                )));
            }
        }

        if parsed.host_str().is_none() {
            return Err(DomainError::Validation("URL must include a host".into()));
        }

        let raw = parsed.to_string();
        Ok(Self { raw, parsed })
    }

    pub fn as_str(&self) -> &str {
        &self.raw
    }

    pub fn kind(&self) -> LinkKind {
        LinkKind::infer_from_url(&self.parsed)
    }
}

pub fn normalize_labels(raw: Vec<String>) -> Result<Vec<String>, DomainError> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().count() > MAX_LABEL_LEN {
            return Err(DomainError::Validation(format!(
                "link label '{trimmed}' exceeds {MAX_LABEL_LEN} characters"
            )));
        }
        let key = trimmed.to_lowercase();
        if seen.insert(key) {
            out.push(trimmed.to_string());
        }
    }
    if out.len() > MAX_LABELS {
        return Err(DomainError::Validation(format!(
            "at most {MAX_LABELS} labels per link"
        )));
    }
    Ok(out)
}

pub fn normalize_link_title(raw: Option<String>) -> Result<Option<String>, DomainError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim().to_string();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_LINK_TITLE_LEN {
        return Err(DomainError::Validation(format!(
            "link title must be at most {MAX_LINK_TITLE_LEN} characters"
        )));
    }
    Ok(Some(trimmed))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SpotLink {
    pub id: LinkId,
    pub spot_id: SpotId,
    pub url: String,
    pub kind: LinkKind,
    pub title: Option<String>,
    pub labels: Vec<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone)]
pub struct CreateLinkInput {
    pub url: SpotUrl,
    pub title: Option<String>,
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateLinkInput {
    pub url: Option<SpotUrl>,
    pub title: PatchField<String>,
    pub labels: Option<Vec<String>>,
}

#[cfg(test)]
mod tests {
    use super::{LinkKind, SpotUrl, normalize_labels};

    #[test]
    fn link_kind_inferred_from_host_variants() {
        let cases = [
            (
                "https://www.wikiloc.com/hiking-trails/ordesa-123",
                LinkKind::Wikiloc,
            ),
            ("https://loc.wiki/t/999", LinkKind::Wikiloc),
            ("https://maps.app.goo.gl/abc123", LinkKind::GoogleMaps),
            (
                "https://www.google.es/maps/place/Ordesa",
                LinkKind::GoogleMaps,
            ),
            ("https://maps.google.com/?q=42.6,0.1", LinkKind::GoogleMaps),
            ("https://maps.google.evil.com/?q=42.6,0.1", LinkKind::Web),
            ("https://vm.tiktok.com/ZM123/", LinkKind::Tiktok),
            ("https://www.instagram.com/reel/abc/", LinkKind::Instagram),
            ("https://example.org/blog/pyrenees", LinkKind::Web),
        ];
        for (raw, expected) in cases {
            let parsed = SpotUrl::parse(raw).unwrap();
            assert_eq!(parsed.kind(), expected, "failed for {raw}");
        }
    }

    #[test]
    fn link_rejects_non_http_schemes() {
        assert!(SpotUrl::parse("javascript:alert(1)").is_err());
        assert!(SpotUrl::parse("file:///etc/passwd").is_err());
        assert!(SpotUrl::parse("ftp://example.com/a.gpx").is_err());
    }

    #[test]
    fn link_labels_normalized_and_deduped() {
        let clean = normalize_labels(vec![
            " Parking ".into(),
            "parking".into(),
            "".into(),
            "   ".into(),
            "loop ruta".into(),
        ])
        .unwrap();
        assert_eq!(clean, vec!["Parking", "loop ruta"]);
    }
}
