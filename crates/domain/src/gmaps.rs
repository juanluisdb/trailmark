use serde::Serialize;
use url::Url;
use utoipa::ToSchema;

use crate::Coordinates;
use crate::link::is_known_google_tld;

#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct ResolvedUrlCoords {
    pub lat: f64,
    pub lng: f64,
    pub suggested_title: Option<String>,
    pub resolved_url: String,
}

/// Strict allowlist for Google Maps redirect/link hosts (no wildcard TLD matching).
pub fn is_allowed_gmaps_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    if lower == "maps.app.goo.gl" || lower == "goo.gl" {
        return true;
    }
    let rest = lower
        .strip_prefix("maps.google.")
        .or_else(|| lower.strip_prefix("www.google."))
        .or_else(|| lower.strip_prefix("consent.google."))
        .or_else(|| lower.strip_prefix("google."));
    rest.is_some_and(is_known_google_tld)
}

pub fn unwrap_consent_url(url: &Url) -> Option<Url> {
    let host = url.host_str()?.to_ascii_lowercase();
    if !host.starts_with("consent.google.") {
        return None;
    }
    let (_, target) = url.query_pairs().find(|(k, _)| k == "continue")?;
    Url::parse(&target).ok()
}

/// Extracts pinned coordinates from a Google Maps URL in strict priority:
/// 1. `!3d{lat}!4d{lng}` (actual pin location)
/// 2. `?q={lat},{lng}` / `ll={lat},{lng}` / `destination={lat},{lng}`
/// 3. `/@{lat},{lng}` (map viewport center fallback)
pub fn extract_gmaps_coords(url: &Url) -> Option<ResolvedUrlCoords> {
    let full = url.as_str();
    let suggested_title = extract_place_title(url);

    if let Some(coords) = extract_bang_3d_4d(full) {
        return Some(ResolvedUrlCoords {
            lat: coords.lat,
            lng: coords.lng,
            suggested_title,
            resolved_url: full.to_string(),
        });
    }

    for (key, value) in url.query_pairs() {
        if matches!(key.as_ref(), "q" | "ll" | "destination" | "query")
            && let Some(coords) = parse_lat_lng_pair(&value)
        {
            return Some(ResolvedUrlCoords {
                lat: coords.lat,
                lng: coords.lng,
                suggested_title,
                resolved_url: full.to_string(),
            });
        }
    }

    if let Some(coords) = extract_at_viewport(full) {
        return Some(ResolvedUrlCoords {
            lat: coords.lat,
            lng: coords.lng,
            suggested_title,
            resolved_url: full.to_string(),
        });
    }

    None
}

fn extract_bang_3d_4d(raw: &str) -> Option<Coordinates> {
    let mut last_match = None;
    let mut rest = raw;
    while let Some(idx) = rest.find("!3d") {
        let after_3d = &rest[idx + 3..];
        if let Some(idx_4d) = after_3d.find("!4d") {
            let lat_str = &after_3d[..idx_4d];
            let after_4d = &after_3d[idx_4d + 3..];
            let lng_end = after_4d
                .find(|c: char| !c.is_ascii_digit() && c != '.' && c != '-')
                .unwrap_or(after_4d.len());
            let lng_str = &after_4d[..lng_end];
            if let (Ok(lat), Ok(lng)) = (lat_str.parse::<f64>(), lng_str.parse::<f64>())
                && let Ok(coords) = Coordinates::new(lat, lng)
            {
                last_match = Some(coords);
            }
        }
        rest = after_3d;
    }
    last_match
}

fn extract_at_viewport(raw: &str) -> Option<Coordinates> {
    let idx = raw.find("/@")?;
    let after = &raw[idx + 2..];
    let mut parts = after.split(',');
    let lat_str = parts.next()?;
    let lng_str = parts.next()?;
    let lat = lat_str.parse::<f64>().ok()?;
    let lng = lng_str.parse::<f64>().ok()?;
    Coordinates::new(lat, lng).ok()
}

fn parse_lat_lng_pair(raw: &str) -> Option<Coordinates> {
    let trimmed = raw.trim().strip_prefix("loc:").unwrap_or(raw.trim());
    let mut parts = trimmed.split(',');
    let lat = parts.next()?.trim().parse::<f64>().ok()?;
    let lng_raw = parts.next()?.trim();
    let lng_clean = lng_raw.split_whitespace().next().unwrap_or(lng_raw);
    let lng = lng_clean.parse::<f64>().ok()?;
    Coordinates::new(lat, lng).ok()
}

fn extract_place_title(url: &Url) -> Option<String> {
    let mut segments = url.path_segments()?;
    while let Some(seg) = segments.next() {
        if seg == "place" {
            let raw_title = segments.next()?;
            let plus_decoded = raw_title.replace('+', " ");
            let decoded = percent_decode(&plus_decoded);
            let trimmed = decoded.trim();
            if !trimmed.is_empty() && parse_lat_lng_pair(trimmed).is_none() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3])
            && let Ok(val) = u8::from_str_radix(hex_str, 16)
        {
            out.push(val);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use url::Url;

    use super::{extract_gmaps_coords, is_allowed_gmaps_host, unwrap_consent_url};

    #[test]
    fn google_maps_parser_prefers_pin_over_viewport() {
        let url = Url::parse(
            "https://www.google.es/maps/place/Lago+di+Sorapis/@42.6000,0.1000,12z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d46.5123!4d12.2224!16s%2Fg%2F123",
        )
        .unwrap();
        let res = extract_gmaps_coords(&url).unwrap();
        assert_eq!(res.lat, 46.5123);
        assert_eq!(res.lng, 12.2224);
        assert_eq!(res.suggested_title.as_deref(), Some("Lago di Sorapis"));
    }

    #[test]
    fn google_maps_parser_unwraps_eu_consent_redirect() {
        let consent = Url::parse(
            "https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FOrdesa%2F%4042.6510%2C-0.0550%2C14z&gl=ES",
        )
        .unwrap();
        let target = unwrap_consent_url(&consent).unwrap();
        let res = extract_gmaps_coords(&target).unwrap();
        assert_eq!(res.lat, 42.6510);
        assert_eq!(res.lng, -0.0550);
        assert_eq!(res.suggested_title.as_deref(), Some("Ordesa"));
    }

    #[test]
    fn allowlist_blocks_lookalike_domains() {
        assert!(is_allowed_gmaps_host("maps.app.goo.gl"));
        assert!(is_allowed_gmaps_host("www.google.es"));
        assert!(is_allowed_gmaps_host("consent.google.com"));
        assert!(!is_allowed_gmaps_host("maps.google.evil.com"));
        assert!(!is_allowed_gmaps_host("127.0.0.1"));
        assert!(!is_allowed_gmaps_host("evil.example"));
    }
}
