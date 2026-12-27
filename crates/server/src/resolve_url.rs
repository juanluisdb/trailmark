use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{COOKIE, LOCATION, USER_AGENT};
use serde::Deserialize;
use url::Url;
use utoipa::ToSchema;

use domain::{
    ResolvedUrlCoords, extract_gmaps_coords, is_allowed_gmaps_host, refine_gmaps_title,
    strip_leading_title_from_location, unwrap_consent_url,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::AppJson;
use crate::geocode::ReverseGeocodeDetails;

const MAX_REDIRECTS: usize = 5;
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Deserialize, ToSchema)]
pub struct ResolveUrlRequest {
    pub url: String,
}

pub fn build_safe_http_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(RESOLVE_TIMEOUT)
        .dns_resolver(Arc::new(GlobalIpOnlyResolver))
        .build()
}

struct GlobalIpOnlyResolver;

impl Resolve for GlobalIpOnlyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addrs = tokio::net::lookup_host((host.as_str(), 443)).await?;
            let safe: Vec<SocketAddr> = addrs.filter(|addr| is_global_ip(addr.ip())).collect();
            if safe.is_empty() {
                return Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "blocked non-public IP resolution",
                ))
                    as Box<dyn std::error::Error + Send + Sync>);
            }
            let iter: Addrs = Box::new(safe.into_iter());
            Ok(iter)
        })
    }
}

pub fn is_global_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_global_v4(v4),
        IpAddr::V6(v6) => is_global_v6(v6),
    }
}

fn is_global_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    let is_cgnat = a == 100 && (64..=127).contains(&b);
    let is_benchmark = a == 198 && (18..=19).contains(&b);
    let is_doc = (a == 192 && b == 0 && c == 2)
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113);

    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || is_cgnat
        || is_benchmark
        || is_doc
        || a >= 240)
}

fn is_global_v6(ip: Ipv6Addr) -> bool {
    if let Some(mapped) = ip.to_ipv4_mapped() {
        return is_global_v4(mapped);
    }
    let segs = ip.segments();
    let is_v4_compat = segs[0..6] == [0, 0, 0, 0, 0, 0] && (segs[6] != 0 || segs[7] > 1);
    let is_ula = (segs[0] & 0xfe00) == 0xfc00;
    let is_link_local = (segs[0] & 0xffc0) == 0xfe80;
    let is_site_local = (segs[0] & 0xffc0) == 0xfec0;
    let is_nat64 = segs[0] == 0x0064 && segs[1] == 0xff9b;
    let is_6to4 = segs[0] == 0x2002;
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_v4_compat
        || is_ula
        || is_link_local
        || is_site_local
        || is_nat64
        || is_6to4)
}

fn validate_allowed_url(url: &Url) -> Result<(), ApiError> {
    if url.scheme() != "https" {
        return Err(ApiError::bad_request(
            "only https Google Maps URLs can be resolved",
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ApiError::bad_request("URL must not include credentials"));
    }
    if let Some(port) = url.port()
        && port != 443
    {
        return Err(ApiError::bad_request(
            "only standard HTTPS port 443 is allowed",
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| ApiError::bad_request("URL is missing host"))?;
    if !is_allowed_gmaps_host(host) {
        return Err(ApiError::bad_request(format!(
            "host '{host}' is not an allowed Google Maps domain"
        )));
    }
    Ok(())
}

async fn resolve_redirect_chain<V, F, Fut>(
    raw_url: &str,
    validate: V,
    fetch_location: F,
) -> Result<ResolvedUrlCoords, ApiError>
where
    V: Fn(&Url) -> Result<(), ApiError>,
    F: Fn(Url) -> Fut,
    Fut: std::future::Future<Output = Result<Option<String>, ApiError>>,
{
    let mut current =
        Url::parse(raw_url.trim()).map_err(|_| ApiError::bad_request("invalid URL"))?;
    validate(&current)?;

    let mut hops = 0usize;
    loop {
        if let Some(unwrapped) = unwrap_consent_url(&current) {
            validate(&unwrapped)?;
            current = unwrapped;
        }
        if let Some(coords) = extract_gmaps_coords(&current) {
            return Ok(coords);
        }
        if hops >= MAX_REDIRECTS {
            break;
        }

        let Some(loc) = fetch_location(current.clone()).await? else {
            break;
        };
        let next = current
            .join(&loc)
            .map_err(|_| ApiError::unprocessable("invalid redirect target"))?;
        validate(&next)?;
        current = next;
        hops += 1;
    }

    Err(ApiError::unprocessable(
        "could not extract coordinates from this link; drop a pin on the map instead",
    ))
}

fn enrich_resolved_coords(
    mut resolved: ResolvedUrlCoords,
    rev: ReverseGeocodeDetails,
) -> ResolvedUrlCoords {
    resolved.suggested_title = match resolved.suggested_title {
        Some(raw) => Some(refine_gmaps_title(
            &raw,
            rev.name.as_deref(),
            rev.city.as_deref(),
            rev.postcode.as_deref(),
        )),
        None => rev.name.or(rev.city),
    };
    resolved.location_label = match (resolved.suggested_title.as_deref(), rev.location_label) {
        (Some(title), Some(loc)) => strip_leading_title_from_location(title, &loc),
        (_, loc) => loc,
    };
    resolved
}

#[utoipa::path(
    post,
    path = "/api/v1/resolve-url",
    request_body = ResolveUrlRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Coordinates extracted from Google Maps URL", body = ResolvedUrlCoords),
        (status = 400, description = "Invalid or disallowed URL", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 422, description = "URL did not expose extractable coordinates", body = ApiErrorBody)
    )
)]
pub async fn resolve_url(
    State(state): State<AppState>,
    AppJson(req): AppJson<ResolveUrlRequest>,
) -> Result<Json<ResolvedUrlCoords>, ApiError> {
    let http = state.http.clone();
    let mut resolved = resolve_redirect_chain(&req.url, validate_allowed_url, move |url| {
        let http = http.clone();
        async move {
            let resp = http
                .get(url)
                .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
                .header(COOKIE, "SOCS=CAI")
                .send()
                .await
                .map_err(|_| {
                    ApiError::unprocessable("could not reach Google Maps URL to expand coordinates")
                })?;
            if !resp.status().is_redirection() {
                return Ok(None);
            }
            Ok(resp
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string))
        }
    })
    .await?;

    if let Ok(Ok(Some(rev))) = tokio::time::timeout(
        Duration::from_millis(1500),
        state.geocode.reverse_details(resolved.lat, resolved.lng),
    )
    .await
    {
        resolved = enrich_resolved_coords(resolved, rev);
    }

    Ok(Json(resolved))
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

    use url::Url;

    use super::{
        enrich_resolved_coords, is_global_ip, resolve_redirect_chain, validate_allowed_url,
    };
    use crate::geocode::ReverseGeocodeDetails;
    use domain::ResolvedUrlCoords;

    #[test]
    fn enrich_resolved_coords_refines_title_and_strips_redundant_location_prefix() {
        let base = ResolvedUrlCoords {
            lat: 42.6436,
            lng: 2.4568,
            suggested_title: Some("66500 Eus, Francia".into()),
            location_label: None,
            resolved_url: "https://www.google.es/maps/place/66500+Eus".into(),
        };
        let rev = ReverseGeocodeDetails {
            name: Some("Eus".into()),
            city: Some("Eus".into()),
            postcode: Some("66500".into()),
            location_label: Some("Eus, Occitanie, France".into()),
        };
        let enriched = enrich_resolved_coords(base, rev);
        assert_eq!(enriched.suggested_title.as_deref(), Some("Eus"));
        assert_eq!(
            enriched.location_label.as_deref(),
            Some("Occitanie, France")
        );
    }

    #[test]
    fn ip_filter_blocks_private_loopback_metadata_cgnat_and_special_v6() {
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))));
        assert!(!is_global_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));
        assert!(!is_global_ip(IpAddr::V6(
            "::ffff:127.0.0.1".parse().unwrap()
        )));
        assert!(!is_global_ip(IpAddr::V6("fc00::1".parse().unwrap())));
        assert!(!is_global_ip(IpAddr::V6("fe80::1".parse().unwrap())));
        assert!(!is_global_ip(IpAddr::V6(
            "64:ff9b::127.0.0.1".parse().unwrap()
        )));
        assert!(!is_global_ip(IpAddr::V6(
            "2002:7f00:0001::1".parse().unwrap()
        )));
        assert!(is_global_ip(IpAddr::V4(Ipv4Addr::new(142, 250, 185, 46))));
    }

    #[test]
    fn allowlist_rejects_non_443_ports_and_userinfo() {
        assert!(
            validate_allowed_url(&Url::parse("https://www.google.com:8443/maps").unwrap()).is_err()
        );
        assert!(
            validate_allowed_url(&Url::parse("https://user:pass@www.google.com/maps").unwrap())
                .is_err()
        );
        assert!(validate_allowed_url(&Url::parse("https://www.google.com/maps").unwrap()).is_ok());
    }

    #[tokio::test]
    async fn redirect_loop_extracts_coordinates_on_exact_5th_hop_and_stops_after_5() {
        let resolved = resolve_redirect_chain(
            "https://maps.app.goo.gl/hop0",
            validate_allowed_url,
            |url| async move {
                let next = match url.path() {
                    "/hop0" => Some("https://maps.app.goo.gl/hop1".into()),
                    "/hop1" => Some("https://www.google.es/maps/hop2".into()),
                    "/maps/hop2" => Some("https://www.google.es/maps/hop3".into()),
                    "/maps/hop3" => Some("https://www.google.es/maps/hop4".into()),
                    "/maps/hop4" => Some(
                        "https://www.google.es/maps/place/Ordesa/@42.0,0.0,10z/data=!3d42.651!4d-0.055"
                            .into(),
                    ),
                    _ => None,
                };
                Ok(next)
            },
        )
        .await
        .unwrap();

        assert_eq!(resolved.lat, 42.651);
        assert_eq!(resolved.lng, -0.055);
        assert_eq!(resolved.suggested_title.as_deref(), Some("Ordesa"));

        // Redirecting to a disallowed host mid-chain fails validation with 400
        let ssrf_mid_chain = resolve_redirect_chain(
            "https://maps.app.goo.gl/start",
            validate_allowed_url,
            |_| async { Ok(Some("https://maps.google.evil.com/maps/@42,0,10z".into())) },
        )
        .await;
        assert!(ssrf_mid_chain.is_err());
    }
}
