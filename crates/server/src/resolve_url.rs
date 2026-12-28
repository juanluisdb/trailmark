use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{COOKIE, LOCATION, USER_AGENT};
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;

use domain::{
    Coordinates, ResolveUrlResponse, ResolvedUrlCoords, extract_gmaps_coords,
    is_allowed_gmaps_host, is_short_gmaps_host, parse_gmaps_place_slug, refine_gmaps_title,
    strip_leading_title_from_location, unwrap_consent_url, validate_google_place_id,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::AppJson;
use crate::geocode::ReverseGeocodeDetails;

const MAX_REDIRECTS: usize = 5;
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);
const GOOGLE_API_TIMEOUT: Duration = Duration::from_secs(6);
const DEFAULT_MAPSTOOLS_BASE_URL: &str = "https://mapstools.googleapis.com";
const DEFAULT_PLACES_BASE_URL: &str = "https://places.googleapis.com";

#[derive(Debug, Deserialize, ToSchema)]
pub struct ResolveUrlRequest {
    pub url: String,
}

#[derive(Clone)]
struct SecretApiKey(Arc<str>);

impl SecretApiKey {
    fn new(raw: String) -> Self {
        Self(Arc::from(raw))
    }

    fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SecretApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

#[derive(Clone, Debug)]
pub struct GoogleMapsResolver {
    api_key: SecretApiKey,
    mapstools_base_url: String,
    places_base_url: String,
    http: reqwest::Client,
}

impl GoogleMapsResolver {
    pub fn new(api_key: String) -> Self {
        Self::with_endpoints(
            api_key,
            DEFAULT_MAPSTOOLS_BASE_URL.into(),
            DEFAULT_PLACES_BASE_URL.into(),
        )
    }

    pub(crate) fn with_endpoints(
        api_key: String,
        mapstools_base_url: String,
        places_base_url: String,
    ) -> Self {
        let http = reqwest::Client::builder()
            // Never forward X-Goog-Api-Key across redirects.
            .redirect(reqwest::redirect::Policy::none())
            .timeout(GOOGLE_API_TIMEOUT)
            .build()
            .expect("build Google Maps API reqwest client");
        Self {
            api_key: SecretApiKey::new(api_key),
            mapstools_base_url: mapstools_base_url.trim_end_matches('/').to_string(),
            places_base_url: places_base_url.trim_end_matches('/').to_string(),
            http,
        }
    }

    async fn resolve_coords(&self, maps_url: &str) -> Option<Coordinates> {
        let place_id = self.resolve_place_id(maps_url).await?;
        self.fetch_place_location(&place_id).await
    }

    async fn resolve_place_id(&self, maps_url: &str) -> Option<String> {
        #[derive(Serialize)]
        struct Body<'a> {
            urls: [&'a str; 1],
        }
        #[derive(Deserialize)]
        struct Entity {
            place: Option<String>,
        }
        #[derive(Deserialize)]
        struct Resp {
            #[serde(default)]
            entities: Vec<Entity>,
        }

        let endpoint = format!("{}/v1:resolveMapsUrls", self.mapstools_base_url);
        let resp = match self
            .http
            .post(&endpoint)
            .header("X-Goog-Api-Key", self.api_key.expose())
            .json(&Body { urls: [maps_url] })
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                tracing::warn!(
                    timeout = err.is_timeout(),
                    connect = err.is_connect(),
                    "Google resolveMapsUrls request failed"
                );
                return None;
            }
        };

        if !resp.status().is_success() {
            tracing::warn!(
                status = resp.status().as_u16(),
                "Google resolveMapsUrls returned non-success status"
            );
            return None;
        }

        let parsed: Resp = match resp.json().await {
            Ok(body) => body,
            Err(_) => {
                tracing::warn!("Google resolveMapsUrls returned invalid JSON");
                return None;
            }
        };

        let resource = parsed.entities.into_iter().next().and_then(|e| e.place)?;
        let valid = validate_google_place_id(&resource);
        if valid.is_none() {
            tracing::warn!("Google resolveMapsUrls returned unexpected place resource format");
        }
        valid.map(str::to_string)
    }

    async fn fetch_place_location(&self, place_id: &str) -> Option<Coordinates> {
        #[derive(Deserialize)]
        struct LatLng {
            latitude: f64,
            longitude: f64,
        }
        #[derive(Deserialize)]
        struct Resp {
            location: Option<LatLng>,
        }

        let endpoint = format!("{}/v1/places/{place_id}", self.places_base_url);
        let resp = match self
            .http
            .get(&endpoint)
            .header("X-Goog-Api-Key", self.api_key.expose())
            // Essentials SKU only (10k free/month): never request Pro/Enterprise fields here.
            .header("X-Goog-FieldMask", "location")
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                tracing::warn!(
                    timeout = err.is_timeout(),
                    connect = err.is_connect(),
                    "Google Place Details request failed"
                );
                return None;
            }
        };

        if !resp.status().is_success() {
            tracing::warn!(
                status = resp.status().as_u16(),
                "Google Place Details returned non-success status"
            );
            return None;
        }

        let parsed: Resp = match resp.json().await {
            Ok(body) => body,
            Err(_) => {
                tracing::warn!("Google Place Details returned invalid JSON");
                return None;
            }
        };

        let loc = parsed.location?;
        match Coordinates::new(loc.latitude, loc.longitude) {
            Ok(coords) => Some(coords),
            Err(_) => {
                tracing::warn!("Google Place Details returned out-of-range coordinates");
                None
            }
        }
    }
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

#[derive(Debug, PartialEq)]
enum RedirectOutcome {
    Coords(ResolvedUrlCoords),
    ExpandedWithoutCoords(Url),
}

async fn resolve_redirect_chain<V, F, Fut>(
    initial: Url,
    validate: V,
    fetch_location: F,
) -> Result<RedirectOutcome, ApiError>
where
    V: Fn(&Url) -> Result<(), ApiError>,
    F: Fn(Url, usize) -> Fut,
    Fut: std::future::Future<Output = Result<Option<String>, ApiError>>,
{
    let mut current = initial;
    validate(&current)?;

    let mut hops = 0usize;
    loop {
        if let Some(unwrapped) = unwrap_consent_url(&current) {
            validate(&unwrapped)?;
            current = unwrapped;
        }
        if let Some(coords) = extract_gmaps_coords(&current) {
            return Ok(RedirectOutcome::Coords(coords));
        }
        // Only short-link hosts issue redirect hops; www.google.*/maps.google.* serve HTML
        // and trigger anti-bot tarpits without exposing coordinates.
        if !current.host_str().is_some_and(is_short_gmaps_host) {
            return Ok(RedirectOutcome::ExpandedWithoutCoords(current));
        }
        if hops >= MAX_REDIRECTS {
            return Err(ApiError::unprocessable(
                "Google Maps short link exceeded redirect limit",
            ));
        }

        let Some(loc) = fetch_location(current.clone(), hops).await? else {
            return Err(ApiError::unprocessable(
                "Google Maps short link did not redirect",
            ));
        };
        let next = current
            .join(&loc)
            .map_err(|_| ApiError::unprocessable("invalid redirect target"))?;
        validate(&next)?;
        current = next;
        hops += 1;
    }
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

async fn maybe_enrich_with_reverse(
    state: &AppState,
    resolved: ResolvedUrlCoords,
) -> ResolvedUrlCoords {
    if let Ok(Ok(Some(rev))) = tokio::time::timeout(
        Duration::from_millis(1500),
        state.geocode.reverse_details(resolved.lat, resolved.lng),
    )
    .await
    {
        enrich_resolved_coords(resolved, rev)
    } else {
        resolved
    }
}

async fn resolve_with_google_maps(
    state: &AppState,
    maps_url: &str,
    suggested_title: Option<String>,
    resolved_url: String,
) -> Option<ResolveUrlResponse> {
    let google = state.google_maps.as_ref()?;
    let coords = google.resolve_coords(maps_url).await?;
    let base = ResolvedUrlCoords {
        lat: coords.lat,
        lng: coords.lng,
        suggested_title,
        location_label: None,
        resolved_url,
    };
    Some(maybe_enrich_with_reverse(state, base).await.into())
}

async fn resolve_url_with_fetcher<F, Fut>(
    state: &AppState,
    initial: Url,
    fetch_location: F,
) -> Result<ResolveUrlResponse, ApiError>
where
    F: Fn(Url, usize) -> Fut,
    Fut: std::future::Future<Output = Result<Option<String>, ApiError>>,
{
    match resolve_redirect_chain(initial.clone(), validate_allowed_url, fetch_location).await {
        Ok(RedirectOutcome::Coords(resolved)) => {
            let enriched = maybe_enrich_with_reverse(state, resolved).await;
            Ok(enriched.into())
        }
        Ok(RedirectOutcome::ExpandedWithoutCoords(expanded)) => {
            let (suggested_title, search_query) = parse_gmaps_place_slug(&expanded);
            if let Some(resolved) = resolve_with_google_maps(
                state,
                expanded.as_str(),
                suggested_title.clone(),
                expanded.to_string(),
            )
            .await
            {
                return Ok(resolved);
            }
            Ok(ResolveUrlResponse::NeedsLocation {
                suggested_title,
                search_query,
                resolved_url: expanded.to_string(),
            })
        }
        Err(short_err) => {
            // If an SSRF/validation 400 occurred mid-chain, never bypass it.
            if short_err.status == StatusCode::UNPROCESSABLE_ENTITY
                && let Some(resolved) =
                    resolve_with_google_maps(state, initial.as_str(), None, initial.to_string())
                        .await
            {
                return Ok(resolved);
            }
            Err(short_err)
        }
    }
}

#[utoipa::path(
    post,
    path = "/api/v1/resolve-url",
    request_body = ResolveUrlRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Coordinates resolved or expanded link ready for interactive placement", body = ResolveUrlResponse),
        (status = 400, description = "Invalid or disallowed URL", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 422, description = "Short link could not be reached or was blocked upstream", body = ApiErrorBody)
    )
)]
pub async fn resolve_url(
    State(state): State<AppState>,
    AppJson(req): AppJson<ResolveUrlRequest>,
) -> Result<Json<ResolveUrlResponse>, ApiError> {
    let initial = Url::parse(req.url.trim()).map_err(|_| ApiError::bad_request("invalid URL"))?;
    validate_allowed_url(&initial)?;

    let http = state.http.clone();
    let response = resolve_url_with_fetcher(&state, initial, move |url, hop| {
        let http = http.clone();
        async move {
            let host = url.host_str().unwrap_or("<unknown>").to_string();
            let resp = http
                .get(url)
                .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
                .header(COOKIE, "SOCS=CAI")
                .send()
                .await
                .map_err(|err| {
                    tracing::warn!(
                        %host,
                        hop,
                        timeout = err.is_timeout(),
                        connect = err.is_connect(),
                        "failed to reach Google Maps short link"
                    );
                    if err.is_timeout() {
                        ApiError::unprocessable("timed out reaching Google Maps short link")
                    } else {
                        ApiError::unprocessable("could not reach Google Maps short link")
                    }
                })?;

            let status = resp.status();
            if status == StatusCode::FORBIDDEN || status == StatusCode::TOO_MANY_REQUESTS {
                tracing::warn!(
                    %host,
                    hop,
                    status = status.as_u16(),
                    "Google Maps short link request was blocked upstream"
                );
                return Err(ApiError::unprocessable(
                    "Google Maps blocked the short-link expansion request",
                ));
            }
            if !status.is_redirection() {
                tracing::warn!(
                    %host,
                    hop,
                    status = status.as_u16(),
                    "Google Maps short link did not return a redirect"
                );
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

    Ok(Json(response))
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use axum::http::StatusCode;
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use storage::Storage;
    use url::Url;

    use super::{
        GoogleMapsResolver, RedirectOutcome, enrich_resolved_coords, is_global_ip,
        resolve_redirect_chain, resolve_url_with_fetcher, validate_allowed_url,
    };
    use crate::AppState;
    use crate::auth::AuthConfig;
    use crate::error::ApiError;
    use crate::geocode::ReverseGeocodeDetails;
    use domain::{ResolveUrlResponse, ResolvedUrlCoords};

    #[test]
    fn google_maps_resolver_debug_redacts_api_key() {
        let resolver = GoogleMapsResolver::new("AIzaSySuperSecretKeyValue".into());
        let formatted = format!("{resolver:?}");
        assert!(!formatted.contains("SuperSecret"));
        assert!(formatted.contains("[REDACTED]"));
    }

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
    async fn redirect_loop_fetches_only_short_hosts_and_stops_on_feature_id_place_url() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_clone = calls.clone();
        let outcome = resolve_redirect_chain(
            Url::parse("https://maps.app.goo.gl/SyntheticPin123").unwrap(),
            validate_allowed_url,
            move |url, _hop| {
                let calls = calls_clone.clone();
                async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    assert_eq!(url.host_str(), Some("maps.app.goo.gl"));
                    Ok(Some(
                        "https://www.google.com/maps/place/Pine+Refuge,+Valley+Road,+12,+17000+Alpine+Village,+Ridge/data=!4m2!3m1!1s0x1:0x2".into(),
                    ))
                }
            },
        )
        .await
        .unwrap();

        assert_eq!(calls.load(Ordering::SeqCst), 1);
        match outcome {
            RedirectOutcome::ExpandedWithoutCoords(url) => {
                assert_eq!(url.host_str(), Some("www.google.com"));
            }
            RedirectOutcome::Coords(_) => panic!("expected ExpandedWithoutCoords"),
        }
    }

    #[tokio::test]
    async fn redirect_loop_enforces_max_redirects_and_rejects_unexpanded_short_links() {
        // Exact 5th short-link hop succeeds
        let outcome = resolve_redirect_chain(
            Url::parse("https://maps.app.goo.gl/hop0").unwrap(),
            validate_allowed_url,
            |url, _| async move {
                let next = match url.path() {
                    "/hop0" => Some("https://maps.app.goo.gl/hop1".into()),
                    "/hop1" => Some("https://goo.gl/maps/hop2".into()),
                    "/maps/hop2" => Some("https://maps.app.goo.gl/hop3".into()),
                    "/hop3" => Some("https://goo.gl/maps/hop4".into()),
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

        match outcome {
            RedirectOutcome::Coords(resolved) => {
                assert_eq!(resolved.lat, 42.651);
                assert_eq!(resolved.lng, -0.055);
                assert_eq!(resolved.suggested_title.as_deref(), Some("Ordesa"));
            }
            RedirectOutcome::ExpandedWithoutCoords(_) => panic!("expected Coords"),
        }

        // Exceeding MAX_REDIRECTS (6th hop) while still on a short host fails with 422
        let too_many = resolve_redirect_chain(
            Url::parse("https://maps.app.goo.gl/hop0").unwrap(),
            validate_allowed_url,
            |_, hop| async move { Ok(Some(format!("https://maps.app.goo.gl/hop{}", hop + 1))) },
        )
        .await
        .unwrap_err();
        assert_eq!(too_many.status, StatusCode::UNPROCESSABLE_ENTITY);

        // Non-redirect / missing Location while still on a short host fails with 422
        let no_redirect = resolve_redirect_chain(
            Url::parse("https://maps.app.goo.gl/dead-link").unwrap(),
            validate_allowed_url,
            |_, _| async { Ok(None) },
        )
        .await
        .unwrap_err();
        assert_eq!(no_redirect.status, StatusCode::UNPROCESSABLE_ENTITY);

        // Redirecting to a disallowed host mid-chain fails validation with 400
        let ssrf_mid_chain = resolve_redirect_chain(
            Url::parse("https://maps.app.goo.gl/start").unwrap(),
            validate_allowed_url,
            |_, _| async { Ok(Some("https://maps.google.evil.com/maps/@42,0,10z".into())) },
        )
        .await
        .unwrap_err();
        assert_eq!(ssrf_mid_chain.status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn resolve_url_rescues_422_via_google_api_but_never_bypasses_400_ssrf() {
        let api_calls = Arc::new(AtomicUsize::new(0));
        let api_calls_route = api_calls.clone();

        let mock_google = Router::new()
            .route(
                "/v1:resolveMapsUrls",
                post(move || {
                    let calls = api_calls_route.clone();
                    async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        Json(serde_json::json!({
                            "entities": [{ "place": "places/ChIJSyntheticPlace123" }]
                        }))
                    }
                }),
            )
            .route(
                "/v1/places/ChIJSyntheticPlace123",
                get(|| async {
                    Json(serde_json::json!({
                        "location": { "latitude": 42.1234, "longitude": 2.5678 }
                    }))
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, mock_google).await.unwrap();
        });

        let state_with_key = AppState::new(
            Storage::open_in_memory().unwrap(),
            AuthConfig::disabled(),
            Some("http://127.0.0.1:9/api".into()),
        )
        .with_google_maps(Some(GoogleMapsResolver::with_endpoints(
            "test-google-key".into(),
            base.clone(),
            base,
        )));

        // Mid-chain SSRF 400 must never invoke GoogleMapsResolver
        let ssrf_err = resolve_url_with_fetcher(
            &state_with_key,
            Url::parse("https://maps.app.goo.gl/SyntheticSsrf").unwrap(),
            |_, _| async { Ok(Some("https://maps.google.evil.com/maps/@42,0,10z".into())) },
        )
        .await
        .unwrap_err();
        assert_eq!(ssrf_err.status, StatusCode::BAD_REQUEST);
        assert_eq!(api_calls.load(Ordering::SeqCst), 0);

        // Short-link 422 (e.g. blocked/timeout) is rescued by GoogleMapsResolver
        let rescued = resolve_url_with_fetcher(
            &state_with_key,
            Url::parse("https://maps.app.goo.gl/SyntheticBlocked").unwrap(),
            |_, _| async { Err(ApiError::unprocessable("upstream blocked")) },
        )
        .await
        .unwrap();
        assert_eq!(api_calls.load(Ordering::SeqCst), 1);
        match rescued {
            ResolveUrlResponse::Resolved { lat, lng, .. } => {
                assert_eq!(lat, 42.1234);
                assert_eq!(lng, 2.5678);
            }
            ResolveUrlResponse::NeedsLocation { .. } => panic!("expected Resolved"),
        }

        // Without GoogleMapsResolver, an unexpanded short link returns 422 (not 200 needs_location)
        let state_no_key = AppState::new(
            Storage::open_in_memory().unwrap(),
            AuthConfig::disabled(),
            Some("http://127.0.0.1:9/api".into()),
        );
        let err = resolve_url_with_fetcher(
            &state_no_key,
            Url::parse("https://maps.app.goo.gl/SyntheticDead").unwrap(),
            |_, _| async { Ok(None) },
        )
        .await
        .unwrap_err();
        assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);

        server.abort();
    }
}
