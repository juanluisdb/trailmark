use std::path::PathBuf;

use axum::extract::DefaultBodyLimit;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::routing::get;
use axum::{Json, Router, middleware};
use serde::Serialize;
use storage::Storage;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;
use utoipa::openapi::security::{ApiKey, ApiKeyValue, HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

pub mod auth;
pub mod cf_access;
pub mod error;
pub mod extract;
pub mod geocode;
pub mod resolve_url;
pub mod routes_links;
pub mod routes_lists;
pub mod routes_spots;
pub mod routes_tracks;
pub mod routes_visits;
pub mod tiles;

use crate::auth::{AuthConfig, SESSION_COOKIE_NAME};
use crate::error::ApiError;
use crate::geocode::GeocodeClient;
use crate::resolve_url::{GoogleMapsResolver, build_safe_http_client};
use crate::tiles::TileRouter;

pub const MAX_BODY_BYTES: usize = 256 * 1024;
pub const DEFAULT_PHOTON_URL: &str = "https://photon.komoot.io/api";

#[derive(Clone)]
pub struct AppState {
    pub storage: Storage,
    pub auth: AuthConfig,
    pub http: reqwest::Client,
    pub geocode: GeocodeClient,
    pub tiles: TileRouter,
    pub google_maps: Option<GoogleMapsResolver>,
}

impl AppState {
    pub fn new(storage: Storage, auth: AuthConfig, photon_url: Option<String>) -> Self {
        let http = build_safe_http_client().expect("build reqwest client");
        let geocode_http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .expect("build geocode reqwest client");
        let tile_http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .expect("build tile reqwest client");
        let resolved_photon = photon_url
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_PHOTON_URL.into());
        let geocode = GeocodeClient::new(resolved_photon, geocode_http);
        let tiles = TileRouter::new(tile_http);
        Self {
            storage,
            auth,
            http,
            geocode,
            tiles,
            google_maps: None,
        }
    }

    pub fn with_google_maps(mut self, resolver: Option<GoogleMapsResolver>) -> Self {
        self.google_maps = resolver;
        self
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: &'static str,
}

struct SecurityAddon;

impl Modify for SecurityAddon {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            "bearerAuth",
            SecurityScheme::Http(HttpBuilder::new().scheme(HttpAuthScheme::Bearer).build()),
        );
        components.add_security_scheme(
            "cookieAuth",
            SecurityScheme::ApiKey(ApiKey::Cookie(ApiKeyValue::new(SESSION_COOKIE_NAME))),
        );
    }
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Trailmark API",
        version = "0.1.0",
        description = "Personal spatial bookmark & hiking journal API"
    ),
    modifiers(&SecurityAddon)
)]
pub struct ApiDoc;

#[utoipa::path(
    get,
    path = "/healthz",
    responses((status = 200, description = "Service healthy", body = HealthResponse))
)]
async fn healthz() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok" })
}

pub fn build_openapi() -> utoipa::openapi::OpenApi {
    let (_, _, api) = router_parts();
    api
}

fn router_parts() -> (Router<AppState>, Router<AppState>, utoipa::openapi::OpenApi) {
    let public_api = OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(healthz))
        .routes(routes!(auth::auth_status))
        .routes(routes!(auth::create_session))
        .routes(routes!(auth::logout));

    let protected_api = OpenApiRouter::new()
        .routes(routes!(routes_spots::list_spots, routes_spots::create_spot))
        .routes(routes!(routes_spots::create_spot_once))
        .routes(routes!(
            routes_spots::get_spot,
            routes_spots::update_spot,
            routes_spots::delete_spot
        ))
        .routes(routes!(routes_links::create_link))
        .routes(routes!(
            routes_links::update_link,
            routes_links::delete_link
        ))
        .routes(routes!(routes_lists::list_lists, routes_lists::create_list))
        .routes(routes!(
            routes_lists::update_list,
            routes_lists::delete_list
        ))
        .routes(routes!(routes_lists::set_spot_lists))
        .routes(routes!(
            routes_lists::add_spot_to_list,
            routes_lists::remove_spot_from_list
        ))
        .routes(routes!(routes_visits::create_visit))
        .routes(routes!(
            routes_visits::update_visit,
            routes_visits::delete_visit
        ))
        .routes(routes!(
            routes_tracks::update_track,
            routes_tracks::delete_track
        ))
        .routes(routes!(routes_tracks::download_track_gpx))
        .routes(routes!(resolve_url::resolve_url))
        .routes(routes!(geocode::geocode))
        .routes(routes!(geocode::reverse_geocode))
        .routes(routes!(tiles::get_tile));

    let track_upload_api = OpenApiRouter::new()
        .routes(routes!(routes_tracks::preview_gpx))
        .routes(routes!(routes_tracks::create_track));

    let (public_router, mut openapi) = public_api.split_for_parts();
    let (protected_router, protected_doc) = protected_api.split_for_parts();
    let (track_upload_router, track_upload_doc) = track_upload_api.split_for_parts();
    let protected_router = protected_router
        .merge(track_upload_router.layer(DefaultBodyLimit::max(domain::MAX_GPX_BYTES)));
    openapi.merge(protected_doc);
    openapi.merge(track_upload_doc);
    (public_router, protected_router, openapi)
}

pub fn parse_cors_origin(raw: Option<String>) -> Result<Option<HeaderValue>, String> {
    let Some(trimmed) = raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed == "*" {
        return Err(
            "CORS_ORIGIN cannot be '*' when credentials are enabled; specify an explicit origin (e.g. http://localhost:5173)".into(),
        );
    }
    let parsed = url::Url::parse(&trimmed)
        .map_err(|_| format!("invalid CORS_ORIGIN '{trimmed}': must be a valid http(s) origin"))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(format!(
            "invalid CORS_ORIGIN '{trimmed}': must use http or https with a host"
        ));
    }
    let val = HeaderValue::from_str(&trimmed)
        .map_err(|_| format!("invalid CORS_ORIGIN header value '{trimmed}'"))?;
    Ok(Some(val))
}

pub fn build_app(
    state: AppState,
    web_dir: Option<PathBuf>,
    cors_origin: Option<HeaderValue>,
) -> Router {
    let (public_router, protected_router, openapi) = router_parts();
    let openapi_json = serde_json::to_string_pretty(&openapi).unwrap_or_else(|_| "{}".into());

    let authed_routes = protected_router
        .route(
            "/openapi.json",
            get(move || {
                let spec = openapi_json.clone();
                async move {
                    (
                        StatusCode::OK,
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        spec,
                    )
                }
            }),
        )
        .route(
            "/api/{*rest}",
            axum::routing::any(|| async { ApiError::not_found("endpoint not found") }),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let mut app = public_router
        .merge(authed_routes)
        .with_state(state)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(TraceLayer::new_for_http());

    if let Some(origin) = cors_origin {
        let cors = CorsLayer::new()
            .allow_origin(origin)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
            ])
            .allow_headers([AUTHORIZATION, CONTENT_TYPE])
            .allow_credentials(true);
        app = app.layer(cors);
    }

    if let Some(dir) = web_dir
        && dir.join("index.html").is_file()
    {
        let index = dir.join("index.html");
        let static_service = ServeDir::new(dir).fallback(ServeFile::new(index));
        return app.fallback_service(static_service);
    }

    app
}

#[cfg(test)]
mod tests;
