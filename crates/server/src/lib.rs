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
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

pub mod auth;
pub mod error;
pub mod geocode;
pub mod resolve_url;
pub mod routes_links;
pub mod routes_lists;
pub mod routes_spots;
pub mod routes_visits;

use crate::auth::AuthConfig;
use crate::error::ApiError;
use crate::geocode::GeocodeClient;
use crate::resolve_url::build_safe_http_client;

pub const MAX_BODY_BYTES: usize = 256 * 1024;
pub const DEFAULT_PHOTON_URL: &str = "https://photon.komoot.io/api";

#[derive(Clone)]
pub struct AppState {
    pub storage: Storage,
    pub auth: AuthConfig,
    pub http: reqwest::Client,
    pub geocode: GeocodeClient,
}

impl AppState {
    pub fn new(storage: Storage, auth: AuthConfig, photon_url: Option<String>) -> Self {
        let http = build_safe_http_client().expect("build reqwest client");
        let geocode_http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .expect("build geocode reqwest client");
        let geocode = GeocodeClient::new(
            photon_url.unwrap_or_else(|| DEFAULT_PHOTON_URL.into()),
            geocode_http,
        );
        Self {
            storage,
            auth,
            http,
            geocode,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: &'static str,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ConfigResponse {
    pub basemap_mode: &'static str,
}

#[derive(OpenApi)]
#[openapi(info(
    title = "Trailmark API",
    version = "0.1.0",
    description = "Personal spatial bookmark & hiking journal API"
))]
pub struct ApiDoc;

#[utoipa::path(
    get,
    path = "/healthz",
    responses((status = 200, description = "Service healthy", body = HealthResponse))
)]
async fn healthz() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok" })
}

#[utoipa::path(
    get,
    path = "/api/v1/config",
    responses((status = 200, description = "Client configuration", body = ConfigResponse))
)]
async fn client_config() -> Json<ConfigResponse> {
    Json(ConfigResponse {
        basemap_mode: "open",
    })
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
        .routes(routes!(client_config))
        .routes(routes!(routes_spots::list_spots, routes_spots::create_spot))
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
        .routes(routes!(resolve_url::resolve_url))
        .routes(routes!(geocode::geocode));

    let (public_router, mut openapi) = public_api.split_for_parts();
    let (protected_router, protected_doc) = protected_api.split_for_parts();
    openapi.merge(protected_doc);
    (public_router, protected_router, openapi)
}

pub fn build_app(
    state: AppState,
    web_dir: Option<PathBuf>,
    cors_origin: Option<String>,
) -> Router {
    let (public_router, protected_router, openapi) = router_parts();
    let openapi_json = serde_json::to_string_pretty(&openapi).unwrap_or_else(|_| "{}".into());

    let authed_routes = protected_router.route_layer(middleware::from_fn_with_state(
        state.clone(),
        auth::require_auth,
    ));

    let mut app = public_router
        .merge(authed_routes)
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
        .with_state(state)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES));

    if let Some(origin) = cors_origin
        && let Ok(header_val) = HeaderValue::from_str(origin.trim())
    {
        let cors = CorsLayer::new()
            .allow_origin(header_val)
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
mod tests {
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use http_body_util::BodyExt;
    use storage::Storage;
    use tower::ServiceExt;

    use crate::auth::AuthConfig;
    use crate::{AppState, build_app, build_openapi};

    #[tokio::test]
    async fn spots_links_lists_visits_http_flow_and_json_404() {
        let storage = Storage::open_in_memory().unwrap();
        let app = build_app(AppState::new(storage, AuthConfig::disabled(), None), None, None);

        let create_req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/spots")
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"title":"Ordesa","lat":42.651,"lng":-0.055,"summary":"autumn hike"}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(create_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        let spot_id = body["id"].as_str().unwrap();

        // Attach a Wikiloc link with labels
        let link_req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/spots/{spot_id}/links"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"url":"https://www.wikiloc.com/hiking-trails/ordesa-1","labels":["loop"," Loop "]}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(link_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let link_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(link_body["kind"], "wikiloc");
        assert_eq!(link_body["labels"], serde_json::json!(["loop"]));

        // Create list & attach atomically
        let list_req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/lists")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"name":"Pyrenees"}"#))
            .unwrap();
        let resp = app.clone().oneshot(list_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let list_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        let list_id = list_body["id"].as_str().unwrap();

        let attach_req = Request::builder()
            .method(Method::PUT)
            .uri(format!("/api/v1/lists/{list_id}/spots/{spot_id}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(attach_req).await.unwrap().status(),
            StatusCode::NO_CONTENT
        );

        // Log a visit -> promotes spot from want_to_go to done
        let visit_req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/spots/{spot_id}/visits"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"visited_on":"2026-10-14","rating":5,"notes":"Golden larches"}"#,
            ))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(visit_req).await.unwrap().status(),
            StatusCode::CREATED
        );

        let detail_req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/v1/spots/{spot_id}"))
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(detail_req).await.unwrap();
        let detail: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(detail["status"], "done");
        assert_eq!(detail["links"].as_array().unwrap().len(), 1);
        assert_eq!(detail["visits"].as_array().unwrap().len(), 1);
        assert_eq!(detail["list_ids"], serde_json::json!([list_id]));

        // Unknown API route returns JSON 404 (not HTML)
        let missing_api = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/does-not-exist")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(missing_api).await.unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        let err_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(err_body["code"], "not_found");
    }

    #[tokio::test]
    async fn resolve_url_blocks_ssrf_and_extracts_expanded_google_maps_pin() {
        let storage = Storage::open_in_memory().unwrap();
        let app = build_app(AppState::new(storage, AuthConfig::disabled(), None), None, None);

        for blocked in [
            "http://127.0.0.1:8080/maps",
            "http://169.254.169.254/latest/meta-data/",
            "https://maps.google.evil.com/?q=42.6,0.1",
            "https://evil.example/maps",
        ] {
            let req = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/resolve-url")
                .header("content-type", "application/json")
                .body(Body::from(format!(r#"{{"url":"{blocked}"}}"#)))
                .unwrap();
            let resp = app.clone().oneshot(req).await.unwrap();
            assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "failed for {blocked}");
        }

        // Expanded Google Maps URL resolves offline with zero outbound HTTP calls!
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/resolve-url")
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"url":"https://www.google.es/maps/place/Aneto/@42.0,0.0,10z/data=!3d42.631!4d0.656"}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["lat"], 42.631);
        assert_eq!(body["lng"], 0.656);
        assert_eq!(body["suggested_title"], "Aneto");
    }

    #[tokio::test]
    async fn auth_gate_enforces_bearer_and_session_cookie_while_keeping_status_and_healthz_open() {
        let storage = Storage::open_in_memory().unwrap();
        let auth = AuthConfig::from_token(Some("secret-123".into()), false);
        let app = build_app(AppState::new(storage, auth, None), None, None);

        // Public healthz & auth/status work unauthenticated
        assert_eq!(
            app.clone()
                .oneshot(Request::get("/healthz").body(Body::empty()).unwrap())
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );
        let status_resp = app
            .clone()
            .oneshot(Request::get("/api/v1/auth/status").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(status_resp.status(), StatusCode::OK);
        let status_body: serde_json::Value =
            serde_json::from_slice(&status_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(status_body["auth_required"], true);
        assert_eq!(status_body["authenticated"], false);

        // Protected endpoint rejects missing & wrong token
        assert_eq!(
            app.clone()
                .oneshot(Request::get("/api/v1/spots").body(Body::empty()).unwrap())
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            app.clone()
                .oneshot(
                    Request::get("/api/v1/spots")
                        .header("authorization", "Bearer wrong")
                        .body(Body::empty())
                        .unwrap()
                )
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );

        // Valid Bearer token succeeds
        assert_eq!(
            app.clone()
                .oneshot(
                    Request::get("/api/v1/spots")
                        .header("authorization", "Bearer secret-123")
                        .body(Body::empty())
                        .unwrap()
                )
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );

        // Session cookie login succeeds and authenticates subsequent requests
        let login_resp = app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"token":"secret-123"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(login_resp.status(), StatusCode::NO_CONTENT);
        let set_cookie = login_resp
            .headers()
            .get("set-cookie")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        assert!(set_cookie.contains("HttpOnly"));
        assert!(set_cookie.contains("SameSite=Strict"));

        let cookie_pair = set_cookie.split(';').next().unwrap();
        assert_eq!(
            app.clone()
                .oneshot(
                    Request::get("/api/v1/spots")
                        .header("cookie", cookie_pair)
                        .body(Body::empty())
                        .unwrap()
                )
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn openapi_spec_exposes_all_v0_routes() {
        let json = serde_json::to_value(build_openapi()).unwrap();
        for path in [
            "/healthz",
            "/api/v1/auth/status",
            "/api/v1/auth/session",
            "/api/v1/config",
            "/api/v1/spots",
            "/api/v1/spots/{id}",
            "/api/v1/spots/{id}/links",
            "/api/v1/links/{link_id}",
            "/api/v1/lists",
            "/api/v1/lists/{id}",
            "/api/v1/spots/{id}/lists",
            "/api/v1/lists/{list_id}/spots/{spot_id}",
            "/api/v1/spots/{id}/visits",
            "/api/v1/visits/{visit_id}",
            "/api/v1/resolve-url",
            "/api/v1/geocode",
        ] {
            assert!(json["paths"][path].is_object(), "missing OpenAPI path {path}");
        }
    }
}
