use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Path, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use reqwest::header::USER_AGENT;
use tokio::sync::Mutex;
use utoipa::IntoParams;

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};

const TILE_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_TILE_CACHE_ENTRIES: usize = 512;
const MAX_TILE_ZOOM: u8 = 18;
const MIN_REGIONAL_ZOOM: u8 = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TileView {
    Topo,
    Satellite,
}

impl TileView {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "topo" => Some(Self::Topo),
            "satellite" => Some(Self::Satellite),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TileRegion {
    Spain,
    France,
    World,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct TileKey {
    view: TileView,
    z: u8,
    x: u32,
    y: u32,
}

#[derive(Clone)]
struct CachedTile {
    stored_at: Instant,
    content_type: &'static str,
    bytes: Arc<[u8]>,
}

#[derive(Debug, Clone)]
pub enum TileFetchResult {
    Hit {
        content_type: &'static str,
        bytes: Arc<[u8]>,
    },
    OutOfCoverage,
    UpstreamError,
}

#[derive(Clone)]
pub struct TileRouter {
    http: reqwest::Client,
    cache: Arc<Mutex<HashMap<TileKey, CachedTile>>>,
}

impl TileRouter {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    async fn fetch_tile(&self, view: TileView, z: u8, x: u32, y: u32) -> TileFetchResult {
        if z < MIN_REGIONAL_ZOOM {
            return TileFetchResult::OutOfCoverage;
        }

        let region = classify_tile_region(z, x, y);
        let Some((url, fallback_content_type)) = upstream_tile_url(view, region, z, x, y) else {
            return TileFetchResult::OutOfCoverage;
        };

        let key = TileKey { view, z, x, y };
        {
            let mut cache = self.cache.lock().await;
            if let Some(entry) = cache.get(&key)
                && entry.stored_at.elapsed() < TILE_CACHE_TTL
            {
                return TileFetchResult::Hit {
                    content_type: entry.content_type,
                    bytes: Arc::clone(&entry.bytes),
                };
            }
            cache.retain(|_, entry| entry.stored_at.elapsed() < TILE_CACHE_TTL);
        }

        let resp = match self
            .http
            .get(&url)
            .header(USER_AGENT, "Trailmark/0.1 (personal hiking map)")
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(?view, ?region, z, x, y, error = %err, "upstream tile fetch failed");
                return TileFetchResult::UpstreamError;
            }
        };

        if !resp.status().is_success() {
            tracing::warn!(?view, ?region, z, x, y, status = %resp.status(), "upstream tile returned non-success status");
            return TileFetchResult::UpstreamError;
        }

        let content_type = match resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(fallback_content_type)
        {
            ct if ct.starts_with("image/png") => "image/png",
            ct if ct.starts_with("image/jpeg") => "image/jpeg",
            ct if ct.starts_with("image/webp") => "image/webp",
            other => {
                tracing::warn!(?view, ?region, z, x, y, content_type = other, "upstream tile returned non-image content type");
                return TileFetchResult::UpstreamError;
            }
        };

        let body = match resp.bytes().await {
            Ok(b) if !b.is_empty() => b,
            Ok(_) => {
                tracing::warn!(?view, ?region, z, x, y, "upstream tile returned empty body");
                return TileFetchResult::UpstreamError;
            }
            Err(err) => {
                tracing::warn!(?view, ?region, z, x, y, error = %err, "failed reading upstream tile body");
                return TileFetchResult::UpstreamError;
            }
        };
        let bytes: Arc<[u8]> = Arc::from(body.as_ref());

        let mut cache = self.cache.lock().await;
        if cache.len() >= MAX_TILE_CACHE_ENTRIES {
            cache.clear();
        }
        cache.insert(
            key,
            CachedTile {
                stored_at: Instant::now(),
                content_type,
                bytes: Arc::clone(&bytes),
            },
        );

        TileFetchResult::Hit {
            content_type,
            bytes,
        }
    }
}

pub fn validate_tile_coords(view: &str, z: u8, x: u32, y: u32) -> Result<TileView, ApiError> {
    let parsed = TileView::parse(view)
        .ok_or_else(|| ApiError::bad_request("invalid tile view, expected topo | satellite"))?;
    if z > MAX_TILE_ZOOM {
        return Err(ApiError::bad_request(format!(
            "tile zoom must be between 0 and {MAX_TILE_ZOOM}"
        )));
    }
    let max_coord = 1u32 << z;
    if x >= max_coord || y >= max_coord {
        return Err(ApiError::bad_request(format!(
            "tile coordinates ({x}, {y}) out of range for zoom {z}"
        )));
    }
    Ok(parsed)
}

pub fn tile_point_lat_lng(z: u8, fx: f64, fy: f64) -> (f64, f64) {
    let n = (1u32 << z) as f64;
    let lng = (fx / n) * 360.0 - 180.0;
    let merc_y = std::f64::consts::PI * (1.0 - 2.0 * fy / n);
    let lat = merc_y.sinh().atan().to_degrees();
    (lat, lng)
}

pub fn tile_center_lat_lng(z: u8, x: u32, y: u32) -> (f64, f64) {
    tile_point_lat_lng(z, f64::from(x) + 0.5, f64::from(y) + 0.5)
}

/// Classifies a tile by its center first so inland & Pyrenees border tiles split cleanly,
/// then falls back to inset corners when the center lies over open sea (e.g. Cap de Creus / islands).
pub fn classify_tile_region(z: u8, x: u32, y: u32) -> TileRegion {
    let (clat, clng) = tile_center_lat_lng(z, x, y);
    let center = classify_region(clat, clng);
    if center != TileRegion::World {
        return center;
    }
    let fx = f64::from(x);
    let fy = f64::from(y);
    for (dx, dy) in [(0.1, 0.1), (0.9, 0.1), (0.1, 0.9), (0.9, 0.9)] {
        let (lat, lng) = tile_point_lat_lng(z, fx + dx, fy + dy);
        let corner = classify_region(lat, lng);
        if corner != TileRegion::World {
            return corner;
        }
    }
    TileRegion::World
}

pub fn classify_region(lat: f64, lng: f64) -> TileRegion {
    if point_in_polygon(lng, lat, SPAIN_MAINLAND)
        || point_in_polygon(lng, lat, SPAIN_BALEARICS)
        || point_in_polygon(lng, lat, SPAIN_CANARIES)
    {
        return TileRegion::Spain;
    }
    if point_in_polygon(lng, lat, FRANCE_MAINLAND) || point_in_polygon(lng, lat, FRANCE_CORSICA) {
        return TileRegion::France;
    }
    TileRegion::World
}

pub fn upstream_tile_url(
    view: TileView,
    region: TileRegion,
    z: u8,
    x: u32,
    y: u32,
) -> Option<(String, &'static str)> {
    match (view, region) {
        (TileView::Topo, TileRegion::Spain) => Some((
            format!(
                "https://www.ign.es/wmts/mapa-raster?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=MTN&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png"
            ),
            "image/png",
        )),
        (TileView::Topo, TileRegion::France) => Some((
            format!(
                "https://data.geopf.fr/wmts?REQUEST=GetTile&SERVICE=WMTS&VERSION=1.0.0&TILEMATRIXSET=PM&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILECOL={x}&TILEROW={y}&TILEMATRIX={z}"
            ),
            "image/png",
        )),
        (TileView::Satellite, TileRegion::Spain) => Some((
            format!(
                "https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg"
            ),
            "image/jpeg",
        )),
        (TileView::Satellite, TileRegion::France) => Some((
            format!(
                "https://data.geopf.fr/wmts?REQUEST=GetTile&SERVICE=WMTS&VERSION=1.0.0&TILEMATRIXSET=PM&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILECOL={x}&TILEROW={y}&TILEMATRIX={z}"
            ),
            "image/jpeg",
        )),
        (_, TileRegion::World) => None,
    }
}

fn point_in_polygon(x: f64, y: f64, poly: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let mut j = poly.len().saturating_sub(1);
    for i in 0..poly.len() {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let intersects = ((yi > y) != (yj > y))
            && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if intersects {
            inside = !inside;
        }
        j = i;
    }
    inside
}

// Simplified (lng, lat) border polygons so Spain/France Pyrenees tiles route accurately
// without overlapping bounding boxes. Ordered clockwise along the Pyrenees ridge.
const SPAIN_MAINLAND: &[(f64, f64)] = &[
    // Atlantic NW & Cantabrian coast
    (-9.35, 42.95),
    (-9.25, 43.35),
    (-7.80, 43.80),
    (-5.80, 43.65),
    (-3.80, 43.55),
    (-1.79, 43.38),
    // Pyrenees crest (Spain–France border, west to east)
    (-1.55, 43.25),
    (-1.25, 43.08),
    (-0.75, 42.93),
    (-0.52, 42.79),
    (-0.20, 42.81),
    (0.02, 42.69),
    (0.35, 42.70),
    (0.66, 42.79),
    (0.95, 42.83),
    (1.42, 42.62),
    (1.78, 42.50),
    (1.94, 42.45),
    (2.12, 42.39),
    (2.38, 42.42),
    (2.65, 42.39),
    (2.88, 42.46),
    (3.17, 42.44),
    // Mediterranean coast (slight seaward buffer for Cap de Creus / Costa Brava) & Gibraltar
    (3.55, 42.42),
    (3.55, 41.75),
    (2.35, 41.20),
    (0.90, 40.70),
    (0.15, 38.75),
    (-0.70, 37.55),
    (-2.10, 36.70),
    (-5.60, 35.95),
    (-7.42, 37.18),
    // Portugal border (south to north)
    (-7.15, 38.05),
    (-7.10, 39.00),
    (-7.52, 39.65),
    (-6.85, 40.30),
    (-6.90, 41.05),
    (-6.20, 41.60),
    (-6.60, 41.98),
    (-7.45, 41.82),
    (-8.20, 42.10),
    (-8.90, 41.88),
];

const SPAIN_BALEARICS: &[(f64, f64)] = &[
    (1.10, 38.60),
    (4.40, 38.60),
    (4.40, 40.20),
    (1.10, 40.20),
];

const SPAIN_CANARIES: &[(f64, f64)] = &[
    (-18.30, 27.50),
    (-13.30, 27.50),
    (-13.30, 29.50),
    (-18.30, 29.50),
];

const FRANCE_MAINLAND: &[(f64, f64)] = &[
    // Atlantic & Channel coast
    (-1.79, 43.38),
    (-1.55, 44.50),
    (-1.35, 46.20),
    (-2.60, 47.40),
    (-4.85, 48.40),
    (-2.00, 48.75),
    (-1.90, 49.75),
    (1.60, 50.90),
    (2.55, 51.10),
    // Belgium / Luxembourg / Germany / Switzerland / Italy border
    (4.20, 50.30),
    (5.90, 49.55),
    (8.25, 48.98),
    (7.60, 47.55),
    (6.90, 47.40),
    (6.10, 46.25),
    (6.95, 45.92),
    (7.10, 45.10),
    (6.75, 44.65),
    (7.68, 44.15),
    (7.52, 43.76),
    // Mediterranean coast to Cerbère
    (6.60, 43.10),
    (5.30, 43.25),
    (4.30, 43.40),
    (3.35, 43.15),
    (3.45, 42.46),
    (3.17, 42.44),
    // Pyrenees crest (east to west)
    (2.88, 42.46),
    (2.65, 42.39),
    (2.38, 42.42),
    (2.12, 42.39),
    (1.94, 42.45),
    (1.78, 42.50),
    (1.42, 42.62),
    (0.95, 42.83),
    (0.66, 42.79),
    (0.35, 42.70),
    (0.02, 42.69),
    (-0.20, 42.81),
    (-0.52, 42.79),
    (-0.75, 42.93),
    (-1.25, 43.08),
    (-1.55, 43.25),
];

const FRANCE_CORSICA: &[(f64, f64)] = &[
    (8.45, 41.30),
    (9.65, 41.30),
    (9.65, 43.10),
    (8.45, 43.10),
];

#[derive(Debug, IntoParams)]
#[into_params(parameter_in = Path)]
pub struct TilePathParams {
    /// Semantic map view (`topo` or `satellite`)
    pub view: String,
    pub z: u8,
    pub x: u32,
    pub y: u32,
}

fn tile_response(result: TileFetchResult, auth_enabled: bool) -> Response {
    let cache_control = if auth_enabled {
        HeaderValue::from_static("private, max-age=86400")
    } else {
        HeaderValue::from_static("public, max-age=86400")
    };

    match result {
        TileFetchResult::Hit {
            content_type,
            bytes,
        } => {
            let mut resp = (StatusCode::OK, bytes.to_vec()).into_response();
            resp.headers_mut()
                .insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
            resp.headers_mut().insert(CACHE_CONTROL, cache_control);
            resp
        }
        TileFetchResult::OutOfCoverage => {
            let mut resp = StatusCode::NO_CONTENT.into_response();
            resp.headers_mut().insert(CACHE_CONTROL, cache_control);
            resp
        }
        TileFetchResult::UpstreamError => {
            let mut resp = StatusCode::NO_CONTENT.into_response();
            resp.headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
            resp
        }
    }
}

#[utoipa::path(
    get,
    path = "/api/v1/tiles/{view}/{z}/{x}/{y}",
    params(TilePathParams),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Regional raster map tile", content_type = "image/png"),
        (status = 204, description = "No regional overlay for this tile; fall back to global client base"),
        (status = 400, description = "Invalid tile view or coordinates", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody)
    )
)]
pub async fn get_tile(
    State(state): State<AppState>,
    Path((view, z_raw, x_raw, y_raw)): Path<(String, String, String, String)>,
) -> Result<Response, ApiError> {
    let z: u8 = z_raw
        .parse()
        .map_err(|_| ApiError::bad_request(format!("invalid tile zoom '{z_raw}'")))?;
    let x: u32 = x_raw
        .parse()
        .map_err(|_| ApiError::bad_request(format!("invalid tile x coordinate '{x_raw}'")))?;
    let y: u32 = y_raw
        .parse()
        .map_err(|_| ApiError::bad_request(format!("invalid tile y coordinate '{y_raw}'")))?;
    let parsed_view = validate_tile_coords(&view, z, x, y)?;

    let result = state.tiles.fetch_tile(parsed_view, z, x, y).await;
    Ok(tile_response(result, state.auth.is_enabled()))
}

#[cfg(test)]
mod tests {
    use super::{
        TileRegion, TileView, classify_region, classify_tile_region, tile_center_lat_lng,
        upstream_tile_url, validate_tile_coords,
    };

    #[test]
    fn tile_router_routes_spain_france_pyrenees_border_and_world() {
        // Spanish side of the Pyrenees & Spain
        for (name, lat, lng) in [
            ("Madrid", 40.4168, -3.7038),
            ("Banyoles", 42.1160, 2.7660),
            ("Cadaques", 42.2880, 3.2780),
            ("Cap de Creus", 42.3190, 3.3210),
            ("Camprodon", 42.3130, 2.3650),
            ("Puigcerda", 42.4310, 1.9280),
            ("Vielha", 42.7020, 0.7950),
            ("Torla-Ordesa", 42.6280, -0.1110),
            ("Canfranc", 42.7170, -0.5250),
            ("Palma", 39.5696, 2.6502),
            ("Tenerife", 28.2916, -16.6291),
        ] {
            assert_eq!(
                classify_region(lat, lng),
                TileRegion::Spain,
                "expected Spain for {name}"
            );
        }

        // French side of the Pyrenees & France
        for (name, lat, lng) in [
            ("Eus", 42.6436, 2.4568),
            ("Prades", 42.6170, 2.4220),
            ("Perpignan", 42.6986, 2.8956),
            ("Ceret", 42.4880, 2.7480),
            ("Font-Romeu", 42.5050, 2.0360),
            ("Gavarnie", 42.7330, -0.0110),
            ("Biarritz", 43.4832, -1.5586),
            ("Chamonix", 45.9237, 6.8694),
            ("Ajaccio", 41.9192, 8.7386),
        ] {
            assert_eq!(
                classify_region(lat, lng),
                TileRegion::France,
                "expected France for {name}"
            );
        }

        // Outside Spain and France -> World fallback
        for (name, lat, lng) in [
            ("Dolomites", 46.5123, 12.2224),
            ("Zermatt", 46.0207, 7.7491),
            ("Lisbon", 38.7223, -9.1393),
        ] {
            assert_eq!(
                classify_region(lat, lng),
                TileRegion::World,
                "expected World for {name}"
            );
        }

        assert!(upstream_tile_url(TileView::Topo, TileRegion::Spain, 12, 2000, 1500)
            .unwrap()
            .0
            .contains("ign.es/wmts/mapa-raster"));
        assert!(upstream_tile_url(TileView::Topo, TileRegion::France, 12, 2000, 1500)
            .unwrap()
            .0
            .contains("data.geopf.fr/wmts"));
        assert!(upstream_tile_url(TileView::Topo, TileRegion::World, 12, 2000, 1500).is_none());
        assert!(upstream_tile_url(TileView::Satellite, TileRegion::World, 12, 2000, 1500).is_none());

        // Coastal zoom-10 tiles covering Cap de Creus / Cadaques / Begur route to Spain
        // even when the tile center falls just offshore over the Mediterranean.
        assert_eq!(classify_tile_region(10, 521, 378), TileRegion::Spain);
        assert_eq!(classify_tile_region(10, 521, 379), TileRegion::Spain);
    }

    #[test]
    fn tile_router_rejects_invalid_view_and_out_of_range_xyz() {
        assert_eq!(validate_tile_coords("topo", 10, 500, 500).unwrap(), TileView::Topo);
        assert_eq!(validate_tile_coords("satellite", 0, 0, 0).unwrap(), TileView::Satellite);
        assert!(validate_tile_coords("ign", 10, 500, 500).is_err());
        assert!(validate_tile_coords("topo", 19, 0, 0).is_err());
        assert!(validate_tile_coords("topo", 2, 4, 0).is_err());
        assert!(validate_tile_coords("topo", 2, 0, 4).is_err());

        let (lat, lng) = tile_center_lat_lng(0, 0, 0);
        assert!(lat.abs() < 1e-6);
        assert!(lng.abs() < 1e-6);

        // Upstream errors must never be cached for 24h in client/browser caches.
        let err_resp = super::tile_response(super::TileFetchResult::UpstreamError, false);
        assert_eq!(err_resp.status(), axum::http::StatusCode::NO_CONTENT);
        assert_eq!(
            err_resp.headers()[axum::http::header::CACHE_CONTROL],
            "no-store"
        );
        let ooc_resp = super::tile_response(super::TileFetchResult::OutOfCoverage, false);
        assert_eq!(
            ooc_resp.headers()[axum::http::header::CACHE_CONTROL],
            "public, max-age=86400"
        );
    }
}
