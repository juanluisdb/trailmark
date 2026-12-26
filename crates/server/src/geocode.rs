use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::State;
use reqwest::header::USER_AGENT;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use utoipa::{IntoParams, ToSchema};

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

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GeocodeQuery {
    pub q: String,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub limit: Option<u8>,
}

type GeocodeCache = Arc<Mutex<HashMap<String, (Instant, Vec<GeocodeResult>)>>>;

#[derive(Clone)]
pub struct GeocodeClient {
    base_url: String,
    http: reqwest::Client,
    cache: GeocodeCache,
    last_call: Arc<Mutex<Option<Instant>>>,
}

impl GeocodeClient {
    pub fn new(base_url: String, http: reqwest::Client) -> Self {
        Self {
            base_url,
            http,
            cache: Arc::new(Mutex::new(HashMap::new())),
            last_call: Arc::new(Mutex::new(None)),
        }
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

        {
            let mut last = self.last_call.lock().await;
            if let Some(prev) = *last {
                let elapsed = prev.elapsed();
                if elapsed < MIN_OUTBOUND_GAP {
                    tokio::time::sleep(MIN_OUTBOUND_GAP - elapsed).await;
                }
            }
            *last = Some(Instant::now());
        }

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
    state: Option<String>,
    country: Option<String>,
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
            let subtitle_parts: Vec<&str> = [
                f.properties.city.as_deref(),
                f.properties.state.as_deref(),
                f.properties.country.as_deref(),
            ]
            .into_iter()
            .flatten()
            .filter(|part| *part != title)
            .collect();
            let subtitle = if subtitle_parts.is_empty() {
                None
            } else {
                Some(subtitle_parts.join(", "))
            };
            Some(GeocodeResult {
                title,
                subtitle,
                lat,
                lng,
            })
        })
        .collect()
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

#[cfg(test)]
mod tests {
    use super::{PhotonResponse, parse_photon_features};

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
}
