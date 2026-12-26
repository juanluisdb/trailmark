use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::State;
use reqwest::header::USER_AGENT;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use utoipa::{IntoParams, ToSchema};

use domain::Coordinates;

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::AppQuery;

const CACHE_TTL: Duration = Duration::from_secs(300);
const MAX_CACHE_ENTRIES: usize = 256;
const MIN_OUTBOUND_GAP: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct GeocodeResult {
    pub title: String,
    pub subtitle: Option<String>,
    pub lat: f64,
    pub lng: f64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GeocodeResponse {
    pub items: Vec<GeocodeResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ReverseGeocodeResponse {
    pub title: Option<String>,
    pub location_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReverseGeocodeDetails {
    pub name: Option<String>,
    pub city: Option<String>,
    pub postcode: Option<String>,
    pub location_label: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GeocodeQuery {
    pub q: String,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub limit: Option<u8>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReverseGeocodeQuery {
    pub lat: f64,
    pub lng: f64,
}

type GeocodeCache = Arc<Mutex<HashMap<String, (Instant, Vec<GeocodeResult>)>>>;
type ReverseCache = Arc<Mutex<HashMap<String, (Instant, Option<ReverseGeocodeDetails>)>>>;

#[derive(Clone)]
pub struct GeocodeClient {
    base_url: String,
    reverse_url: String,
    http: reqwest::Client,
    cache: GeocodeCache,
    reverse_cache: ReverseCache,
    last_call: Arc<Mutex<Option<Instant>>>,
}

impl GeocodeClient {
    pub fn new(base_url: String, http: reqwest::Client) -> Self {
        let reverse_url = derive_reverse_url(&base_url);
        Self {
            base_url,
            reverse_url,
            http,
            cache: Arc::new(Mutex::new(HashMap::new())),
            reverse_cache: Arc::new(Mutex::new(HashMap::new())),
            last_call: Arc::new(Mutex::new(None)),
        }
    }

    async fn throttle(&self) {
        let mut last = self.last_call.lock().await;
        if let Some(prev) = *last {
            let elapsed = prev.elapsed();
            if elapsed < MIN_OUTBOUND_GAP {
                tokio::time::sleep(MIN_OUTBOUND_GAP - elapsed).await;
            }
        }
        *last = Some(Instant::now());
    }

    pub async fn search(
        &self,
        q: &str,
        lat: Option<f64>,
        lng: Option<f64>,
        limit: u8,
    ) -> Result<Vec<GeocodeResult>, ApiError> {
        let cache_key = format!(
            "{}|{}|{}|{}",
            q.to_lowercase(),
            lat.map(|v| format!("{v:.2}")).unwrap_or_default(),
            lng.map(|v| format!("{v:.2}")).unwrap_or_default(),
            limit
        );

        {
            let mut cache = self.cache.lock().await;
            if let Some((at, items)) = cache.get(&cache_key)
                && at.elapsed() < CACHE_TTL
            {
                return Ok(items.clone());
            }
            cache.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        }

        self.throttle().await;

        let mut url = url::Url::parse(&self.base_url)
            .map_err(|e| ApiError::internal(format!("invalid PHOTON_URL: {e}")))?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("q", q);
            pairs.append_pair("limit", &limit.to_string());
            if let (Some(lat), Some(lng)) = (lat, lng)
                && lat.is_finite()
                && lng.is_finite()
            {
                pairs.append_pair("lat", &lat.to_string());
                pairs.append_pair("lon", &lng.to_string());
            }
        }

        let resp = self
            .http
            .get(url)
            .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
            .send()
            .await
            .map_err(|_| ApiError::unprocessable("place search temporarily unavailable"))?;

        if !resp.status().is_success() {
            return Err(ApiError::unprocessable(
                "place search returned an error; try clicking the map directly",
            ));
        }

        let payload: PhotonResponse = resp
            .json()
            .await
            .map_err(|_| ApiError::unprocessable("invalid geocoder response"))?;

        let items = parse_photon_features(payload);

        let mut cache = self.cache.lock().await;
        if cache.len() >= MAX_CACHE_ENTRIES {
            cache.clear();
        }
        cache.insert(cache_key, (Instant::now(), items.clone()));
        Ok(items)
    }

    pub async fn reverse_details(
        &self,
        lat: f64,
        lng: f64,
    ) -> Result<Option<ReverseGeocodeDetails>, ApiError> {
        let cache_key = format!("{lat:.4}|{lng:.4}");

        {
            let mut cache = self.reverse_cache.lock().await;
            if let Some((at, cached)) = cache.get(&cache_key)
                && at.elapsed() < CACHE_TTL
            {
                return Ok(cached.clone());
            }
            cache.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        }

        self.throttle().await;

        let mut url = url::Url::parse(&self.reverse_url)
            .map_err(|e| ApiError::internal(format!("invalid Photon reverse URL: {e}")))?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("lat", &lat.to_string());
            pairs.append_pair("lon", &lng.to_string());
            pairs.append_pair("limit", "1");
        }

        let resp = self
            .http
            .get(url)
            .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
            .send()
            .await
            .map_err(|_| ApiError::unprocessable("reverse geocode temporarily unavailable"))?;

        if !resp.status().is_success() {
            return Err(ApiError::unprocessable("reverse geocode returned an error"));
        }

        let payload: PhotonResponse = resp
            .json()
            .await
            .map_err(|_| ApiError::unprocessable("invalid reverse geocoder response"))?;

        let parsed = parse_photon_reverse(payload);

        let mut cache = self.reverse_cache.lock().await;
        if cache.len() >= MAX_CACHE_ENTRIES {
            cache.clear();
        }
        cache.insert(cache_key, (Instant::now(), parsed.clone()));
        Ok(parsed)
    }
}

fn derive_reverse_url(base_url: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    if let Some(prefix) = trimmed.strip_suffix("/api") {
        format!("{prefix}/reverse")
    } else {
        format!("{trimmed}/reverse")
    }
}

#[derive(Debug, Deserialize)]
struct PhotonResponse {
    #[serde(default)]
    features: Vec<PhotonFeature>,
}

#[derive(Debug, Deserialize)]
struct PhotonFeature {
    geometry: PhotonGeometry,
    properties: PhotonProperties,
}

#[derive(Debug, Deserialize)]
struct PhotonGeometry {
    coordinates: [f64; 2],
}

#[derive(Debug, Deserialize)]
struct PhotonProperties {
    name: Option<String>,
    city: Option<String>,
    county: Option<String>,
    state: Option<String>,
    country: Option<String>,
    postcode: Option<String>,
}

fn build_location_label(
    title: Option<&str>,
    city: Option<&str>,
    county: Option<&str>,
    state: Option<&str>,
    country: Option<&str>,
) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for part in [city, state.or(county), country].into_iter().flatten() {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if title.is_some_and(|t| t.eq_ignore_ascii_case(trimmed)) {
            continue;
        }
        if !parts.iter().any(|p| p.eq_ignore_ascii_case(trimmed)) {
            parts.push(trimmed);
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(", "))
    }
}

fn parse_photon_features(payload: PhotonResponse) -> Vec<GeocodeResult> {
    payload
        .features
        .into_iter()
        .filter_map(|f| {
            let [lng, lat] = f.geometry.coordinates;
            if !lat.is_finite() || !lng.is_finite() {
                return None;
            }
            let title = f
                .properties
                .name
                .or(f.properties.city.clone())
                .or(f.properties.state.clone())?;
            let subtitle = build_location_label(
                Some(&title),
                f.properties.city.as_deref(),
                f.properties.county.as_deref(),
                f.properties.state.as_deref(),
                f.properties.country.as_deref(),
            );
            Some(GeocodeResult {
                title,
                subtitle,
                lat,
                lng,
            })
        })
        .collect()
}

fn parse_photon_reverse(payload: PhotonResponse) -> Option<ReverseGeocodeDetails> {
    let f = payload.features.into_iter().next()?;
    let name = f
        .properties
        .name
        .or(f.properties.city.clone())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let city = f
        .properties
        .city
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let postcode = f
        .properties
        .postcode
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let location_label = build_location_label(
        name.as_deref(),
        city.as_deref(),
        f.properties.county.as_deref(),
        f.properties.state.as_deref(),
        f.properties.country.as_deref(),
    );
    if name.is_none() && location_label.is_none() {
        return None;
    }
    Some(ReverseGeocodeDetails {
        name,
        city,
        postcode,
        location_label,
    })
}

#[utoipa::path(
    get,
    path = "/api/v1/geocode",
    params(GeocodeQuery),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Matching places", body = GeocodeResponse),
        (status = 400, description = "Query too short", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 422, description = "Geocoder unavailable", body = ApiErrorBody)
    )
)]
pub async fn geocode(
    State(state): State<AppState>,
    AppQuery(q): AppQuery<GeocodeQuery>,
) -> Result<Json<GeocodeResponse>, ApiError> {
    let trimmed = q.q.trim();
    if trimmed.chars().count() < 2 {
        return Err(ApiError::bad_request(
            "search query must be at least 2 characters",
        ));
    }
    let limit = q.limit.unwrap_or(6).clamp(1, 10);
    let items = state.geocode.search(trimmed, q.lat, q.lng, limit).await?;
    Ok(Json(GeocodeResponse { items }))
}

#[utoipa::path(
    get,
    path = "/api/v1/reverse-geocode",
    params(ReverseGeocodeQuery),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Nearest place and region label for coordinates", body = ReverseGeocodeResponse),
        (status = 400, description = "Invalid coordinates", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 422, description = "Geocoder unavailable", body = ApiErrorBody)
    )
)]
pub async fn reverse_geocode(
    State(state): State<AppState>,
    AppQuery(q): AppQuery<ReverseGeocodeQuery>,
) -> Result<Json<ReverseGeocodeResponse>, ApiError> {
    let coords = Coordinates::new(q.lat, q.lng)?;
    let details = state
        .geocode
        .reverse_details(coords.lat, coords.lng)
        .await?;
    Ok(Json(ReverseGeocodeResponse {
        title: details.as_ref().and_then(|d| d.name.clone()),
        location_label: details.and_then(|d| d.location_label),
    }))
}

#[cfg(test)]
mod tests {
    use super::{PhotonResponse, derive_reverse_url, parse_photon_features, parse_photon_reverse};

    #[test]
    fn parses_photon_features_and_dedups_subtitle() {
        let payload: PhotonResponse = serde_json::from_str(
            r#"{
                "features": [
                    {
                        "geometry": { "coordinates": [-0.055, 42.651] },
                        "properties": { "name": "Torla-Ordesa", "city": "Torla-Ordesa", "state": "Aragón", "country": "Spain" }
                    },
                    {
                        "geometry": { "coordinates": [12.222, 46.512] },
                        "properties": { "name": "Lago di Sorapis", "country": "Italy" }
                    }
                ]
            }"#,
        )
        .unwrap();

        let items = parse_photon_features(payload);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "Torla-Ordesa");
        assert_eq!(items[0].subtitle.as_deref(), Some("Aragón, Spain"));
        assert_eq!(items[0].lat, 42.651);
        assert_eq!(items[0].lng, -0.055);
        assert_eq!(items[1].subtitle.as_deref(), Some("Italy"));
    }

    #[test]
    fn reverse_geocode_parses_photon_locality_postcode_and_url() {
        assert_eq!(
            derive_reverse_url("https://photon.komoot.io/api"),
            "https://photon.komoot.io/reverse"
        );
        let payload: PhotonResponse = serde_json::from_str(
            r#"{
                "features": [
                    {
                        "geometry": { "coordinates": [2.4568, 42.6436] },
                        "properties": {
                            "name": "Eus",
                            "postcode": "66500",
                            "county": "Pyrénées-Orientales",
                            "state": "Occitanie",
                            "country": "France"
                        }
                    }
                ]
            }"#,
        )
        .unwrap();

        let rev = parse_photon_reverse(payload).unwrap();
        assert_eq!(rev.name.as_deref(), Some("Eus"));
        assert_eq!(rev.postcode.as_deref(), Some("66500"));
        assert_eq!(rev.location_label.as_deref(), Some("Occitanie, France"));
    }
}
