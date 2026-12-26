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
    ResolvedUrlCoords, extract_gmaps_coords, is_allowed_gmaps_host, unwrap_consent_url,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};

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
            let safe: Vec<SocketAddr> = addrs
                .filter(|addr| is_global_ip(addr.ip()))
                .collect();
            if safe.is_empty() {
                return Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "blocked non-public IP resolution",
                )) as Box<dyn std::error::Error + Send + Sync>);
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
    let seg0 = ip.segments()[0];
    let is_ula = (seg0 & 0xfe00) == 0xfc00;
    let is_link_local = (seg0 & 0xffc0) == 0xfe80;
    !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || is_ula || is_link_local)
}

fn validate_allowed_url(url: &Url) -> Result<(), ApiError> {
    if url.scheme() != "https" {
        return Err(ApiError::bad_request(
            "only https Google Maps URLs can be resolved",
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

#[utoipa::path(
    post,
    path = "/api/v1/resolve-url",
    request_body = ResolveUrlRequest,
    responses(
        (status = 200, description = "Coordinates extracted from Google Maps URL", body = ResolvedUrlCoords),
        (status = 400, description = "Invalid or disallowed URL", body = ApiErrorBody),
        (status = 422, description = "URL did not expose extractable coordinates", body = ApiErrorBody)
    )
)]
pub async fn resolve_url(
    State(state): State<AppState>,
    Json(req): Json<ResolveUrlRequest>,
) -> Result<Json<ResolvedUrlCoords>, ApiError> {
    let mut current = Url::parse(req.url.trim())
        .map_err(|_| ApiError::bad_request("invalid URL"))?;
    validate_allowed_url(&current)?;

    for _ in 0..=MAX_REDIRECTS {
        if let Some(unwrapped) = unwrap_consent_url(&current) {
            validate_allowed_url(&unwrapped)?;
            current = unwrapped;
        }
        if let Some(coords) = extract_gmaps_coords(&current) {
            return Ok(Json(coords));
        }

        let resp = state
            .http
            .get(current.clone())
            .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
            .header(COOKIE, "SOCS=CAI")
            .send()
            .await
            .map_err(|_| {
                ApiError::unprocessable("could not reach Google Maps URL to expand coordinates")
            })?;

        if !resp.status().is_redirection() {
            break;
        }
        let Some(loc) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) else {
            break;
        };
        let next = current
            .join(loc)
            .map_err(|_| ApiError::unprocessable("invalid redirect target"))?;
        validate_allowed_url(&next)?;
        current = next;
    }

    Err(ApiError::unprocessable(
        "could not extract coordinates from this link; drop a pin on the map instead",
    ))
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

    use super::is_global_ip;

    #[test]
    fn ip_filter_blocks_private_loopback_metadata_cgnat_and_v4_mapped_v6() {
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))));
        assert!(!is_global_ip(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))));
        assert!(!is_global_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));
        assert!(!is_global_ip(IpAddr::V6("::ffff:127.0.0.1".parse().unwrap())));
        assert!(!is_global_ip(IpAddr::V6("fc00::1".parse().unwrap())));
        assert!(!is_global_ip(IpAddr::V6("fe80::1".parse().unwrap())));
        assert!(is_global_ip(IpAddr::V4(Ipv4Addr::new(142, 250, 185, 46))));
    }
}
