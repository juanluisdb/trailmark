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
    pub location_label: Option<String>,
    pub resolved_url: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ResolveUrlResponse {
    Resolved {
        lat: f64,
        lng: f64,
        suggested_title: Option<String>,
        location_label: Option<String>,
        resolved_url: String,
    },
    NeedsLocation {
        suggested_title: Option<String>,
        search_query: Option<String>,
        resolved_url: String,
    },
}

impl From<ResolvedUrlCoords> for ResolveUrlResponse {
    fn from(value: ResolvedUrlCoords) -> Self {
        Self::Resolved {
            lat: value.lat,
            lng: value.lng,
            suggested_title: value.suggested_title,
            location_label: value.location_label,
            resolved_url: value.resolved_url,
        }
    }
}

pub fn strip_leading_title_from_location(title: &str, location: &str) -> Option<String> {
    let clean_title = title.trim();
    let parts: Vec<&str> = location
        .split(',')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let remaining: Vec<&str> = parts
        .into_iter()
        .skip_while(|p| !clean_title.is_empty() && p.to_lowercase() == clean_title.to_lowercase())
        .collect();
    if remaining.is_empty() {
        None
    } else {
        Some(remaining.join(", "))
    }
}

/// Refines a raw Google Maps `/maps/place/<slug>` string using structured OSM reverse-geocode
/// data (zero regex heuristics). Only simplifies when structured data confirms the slug is a
/// formatted locality address; otherwise preserves the Google Maps POI name untouched.
pub fn refine_gmaps_title(
    raw_title: &str,
    reverse_name: Option<&str>,
    reverse_city: Option<&str>,
    reverse_postcode: Option<&str>,
) -> String {
    let trimmed = raw_title.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let candidates: Vec<&str> = [reverse_name, reverse_city]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();

    if let Some(postcode) = reverse_postcode.map(str::trim).filter(|p| !p.is_empty())
        && contains_token_ci(trimmed, postcode)
    {
        for candidate in &candidates {
            if contains_phrase_ci(trimmed, candidate) {
                return (*candidate).to_string();
            }
        }
    }

    if let Some((first, _rest)) = trimmed.split_once(',') {
        let first_clean = first.trim();
        for candidate in &candidates {
            if first_clean.eq_ignore_ascii_case(candidate)
                || first_clean.to_lowercase() == candidate.to_lowercase()
            {
                return (*candidate).to_string();
            }
        }
    }

    trimmed.to_string()
}

fn contains_token_ci(haystack: &str, needle: &str) -> bool {
    let needle_lc = needle.to_lowercase();
    haystack
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .any(|tok| tok.to_lowercase() == needle_lc)
}

fn contains_phrase_ci(haystack: &str, phrase: &str) -> bool {
    let hay = haystack.to_lowercase();
    let p = phrase.to_lowercase();
    if p.is_empty() {
        return false;
    }
    hay.match_indices(&p).any(|(idx, _)| {
        let before_ok = idx == 0
            || !hay[..idx]
                .chars()
                .next_back()
                .is_some_and(char::is_alphanumeric);
        let after_idx = idx + p.len();
        let after_ok = after_idx == hay.len()
            || !hay[after_idx..]
                .chars()
                .next()
                .is_some_and(char::is_alphanumeric);
        before_ok && after_ok
    })
}

/// Hosts that act purely as Google Maps redirect shorteners and should be followed via HTTP.
pub fn is_short_gmaps_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "maps.app.goo.gl" || lower == "goo.gl"
}

/// Validates a Google Places resource name (`"places/<id>"`) before path interpolation.
pub fn validate_google_place_id(resource_name: &str) -> Option<&str> {
    let id = resource_name.strip_prefix("places/")?;
    if id.is_empty() || id.len() > 256 {
        return None;
    }
    if id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        Some(id)
    } else {
        None
    }
}

/// Splits a Google Maps `/maps/place/<slug>` path into a clean `(suggested_title, search_query)`.
/// Multi-part POI + street addresses (e.g. `"Restaurant Name, Street 28, 17820 City, Region"`)
/// separate the display title from the address query so OSM/Photon search receives an address it
/// can actually match.
pub fn parse_gmaps_place_slug(url: &Url) -> (Option<String>, Option<String>) {
    let Some(full) = extract_place_title(url) else {
        return (None, None);
    };
    if let Some((first_raw, rest_raw)) = full.split_once(',') {
        let first = first_raw.trim();
        let rest = rest_raw.trim();
        let first_starts_digit = first.chars().next().is_some_and(|c| c.is_ascii_digit());
        if !first.is_empty() && !rest.is_empty() && !first_starts_digit {
            let rest_parts = rest.split(',').filter(|p| !p.trim().is_empty()).count();
            let rest_has_digit = rest.chars().any(|c| c.is_ascii_digit());
            let query = if rest_parts >= 2 || rest_has_digit {
                rest.to_string()
            } else {
                full.clone()
            };
            return (Some(first.to_string()), Some(query));
        }
    }
    (Some(full.clone()), Some(full))
}

/// Strict allowlist for Google Maps redirect/link hosts (no wildcard TLD matching).
pub fn is_allowed_gmaps_host(host: &str) -> bool {
    if is_short_gmaps_host(host) {
        return true;
    }
    let lower = host.to_ascii_lowercase();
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
            location_label: None,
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
                location_label: None,
                resolved_url: full.to_string(),
            });
        }
    }

    if let Some(coords) = extract_at_viewport(full) {
        return Some(ResolvedUrlCoords {
            lat: coords.lat,
            lng: coords.lng,
            suggested_title,
            location_label: None,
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

    use super::{
        ResolveUrlResponse, extract_gmaps_coords, is_allowed_gmaps_host, is_short_gmaps_host,
        parse_gmaps_place_slug, refine_gmaps_title, unwrap_consent_url, validate_google_place_id,
    };

    #[test]
    fn refine_gmaps_title_uses_structured_reverse_data_without_mangling_pois() {
        assert_eq!(
            refine_gmaps_title("66500 Eus, Francia", Some("Eus"), None, Some("66500")),
            "Eus"
        );
        assert_eq!(
            refine_gmaps_title(
                "66500 Pradesta, Prades",
                Some("Prades"),
                None,
                Some("66500")
            ),
            "Prades"
        );
        assert_eq!(
            refine_gmaps_title("Eus, Francia", Some("Eus"), None, None),
            "Eus"
        );
        assert_eq!(
            refine_gmaps_title(
                "Lago di Sorapis",
                Some("Cortina d'Ampezzo"),
                None,
                Some("32043")
            ),
            "Lago di Sorapis"
        );
        assert_eq!(
            refine_gmaps_title("Route 66 Diner", Some("Flagstaff"), None, Some("86001")),
            "Route 66 Diner"
        );
        assert_eq!(
            refine_gmaps_title("66500 Eus, Francia", None, None, None),
            "66500 Eus, Francia"
        );
        assert_eq!(
            super::strip_leading_title_from_location("Eus", "Eus, Occitanie, France").as_deref(),
            Some("Occitanie, France")
        );
        assert_eq!(
            super::strip_leading_title_from_location("Banyoles", "Catalunya, España").as_deref(),
            Some("Catalunya, España")
        );
    }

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
        assert!(is_short_gmaps_host("maps.app.goo.gl"));
        assert!(is_short_gmaps_host("GOO.GL"));
        assert!(!is_short_gmaps_host("www.google.com"));
        assert!(!is_short_gmaps_host("maps.google.es"));
        assert!(!is_short_gmaps_host("consent.google.com"));
    }

    #[test]
    fn parse_place_slug_splits_poi_and_address_for_search() {
        let poi = Url::parse(
            "https://www.google.com/maps/place/Restaurant+La+Carpa+de+l'Estany,+Passeig+Darder,+28,+17820+Banyoles,+Girona/data=!4m2!3m1!1s0x12bac21f94dd9369:0xfd9be785d843e0f2",
        )
        .unwrap();
        assert_eq!(
            parse_gmaps_place_slug(&poi),
            (
                Some("Restaurant La Carpa de l'Estany".into()),
                Some("Passeig Darder, 28, 17820 Banyoles, Girona".into()),
            )
        );

        let peak = Url::parse("https://www.google.es/maps/place/Pedraforca/data=!4m2").unwrap();
        assert_eq!(
            parse_gmaps_place_slug(&peak),
            (Some("Pedraforca".into()), Some("Pedraforca".into()))
        );

        let village =
            Url::parse("https://www.google.es/maps/place/Eus,+Francia/data=!4m2").unwrap();
        assert_eq!(
            parse_gmaps_place_slug(&village),
            (Some("Eus".into()), Some("Eus, Francia".into()))
        );

        let postcode =
            Url::parse("https://www.google.es/maps/place/66500+Eus,+Francia/data=!4m2").unwrap();
        assert_eq!(
            parse_gmaps_place_slug(&postcode),
            (
                Some("66500 Eus, Francia".into()),
                Some("66500 Eus, Francia".into())
            )
        );

        let bare_coords = Url::parse("https://www.google.com/maps/place/42.12,2.75").unwrap();
        assert_eq!(parse_gmaps_place_slug(&bare_coords), (None, None));
    }

    #[test]
    fn validate_google_place_id_rejects_traversal_and_junk() {
        assert_eq!(
            validate_google_place_id("places/ChIJaZPdlB_CuhIR8uBD2IXnm_0"),
            Some("ChIJaZPdlB_CuhIR8uBD2IXnm_0")
        );
        assert_eq!(validate_google_place_id("ChIJ123"), None);
        assert_eq!(validate_google_place_id("places/"), None);
        assert_eq!(validate_google_place_id("places/../secret"), None);
        assert_eq!(validate_google_place_id("places/abc?key=1"), None);
    }

    #[test]
    fn resolve_url_response_serializes_with_status_tag() {
        let needs = ResolveUrlResponse::NeedsLocation {
            suggested_title: Some("La Carpa".into()),
            search_query: Some("Banyoles".into()),
            resolved_url: "https://www.google.com/maps/place/La+Carpa".into(),
        };
        let json = serde_json::to_value(&needs).unwrap();
        assert_eq!(json["status"], "needs_location");
        assert_eq!(json["suggested_title"], "La Carpa");
        assert_eq!(json["search_query"], "Banyoles");
    }
}
