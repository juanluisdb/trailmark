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
pub mod error;
pub mod extract;
pub mod geocode;
pub mod resolve_url;
pub mod routes_links;
pub mod routes_lists;
pub mod routes_spots;
pub mod routes_visits;
pub mod tiles;

use crate::auth::{AuthConfig, SESSION_COOKIE_NAME};
use crate::error::ApiError;
use crate::geocode::GeocodeClient;
use crate::resolve_url::build_safe_http_client;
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
        }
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
        .routes(routes!(geocode::geocode))
        .routes(routes!(geocode::reverse_geocode))
        .routes(routes!(tiles::get_tile));

    let (public_router, mut openapi) = public_api.split_for_parts();
    let (protected_router, protected_doc) = protected_api.split_for_parts();
    openapi.merge(protected_doc);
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
            "/api/{*rest}",
            axum::routing::any(|| async { ApiError::not_found("endpoint not found") }),
        )
        .route_layer(middleware::from_fn_with_state(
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
mod tests {
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use http_body_util::BodyExt;
    use storage::Storage;
    use tower::ServiceExt;

    use crate::auth::AuthConfig;
    use crate::{AppState, build_app, build_openapi, parse_cors_origin};

    #[tokio::test]
    async fn spots_links_lists_visits_http_flow_and_json_errors() {
        let storage = Storage::open_in_memory().unwrap();
        let app = build_app(
            AppState::new(storage, AuthConfig::disabled(), None),
            None,
            None,
        );

        // Malformed JSON and bad query params return ApiErrorBody JSON (not text/plain)
        let bad_json = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/spots")
            .header("content-type", "application/json")
            .body(Body::from("{not-json"))
            .unwrap();
        let resp = app.clone().oneshot(bad_json).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(resp.headers()["content-type"], "application/json");
        let err_json: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(err_json["code"], "validation_error");

        let bad_query = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/spots?status=nope")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(bad_query).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(resp.headers()["content-type"], "application/json");

        let create_req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/spots")
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"title":"Ordesa","location_label":"Aragón, Spain","lat":42.651,"lng":-0.055,"summary":"autumn hike"}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(create_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["location_label"], "Aragón, Spain");
        let spot_id = body["id"].as_str().unwrap();

        // Explicit null on non-nullable PATCH field returns 400
        let null_title = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/v1/spots/{spot_id}"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"title":null}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(null_title).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        let link_req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/spots/{spot_id}/links"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"url":"https://www.wikiloc.com/hiking-trails/ordesa-1","title":"Main circular route","labels":["route"," Route "]}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(link_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let link_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(link_body["kind"], "wikiloc");
        assert_eq!(link_body["title"], "Main circular route");
        assert_eq!(link_body["labels"], serde_json::json!(["route"]));
        let link_id = link_body["id"].as_str().unwrap();

        // PATCH /api/v1/links/{link_id}: 200 update, 400 explicit null url, 409 duplicate, 404 unknown
        let patch_link = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/v1/links/{link_id}"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"title":"Updated route","labels":["route","parking"]}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(patch_link).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let patched_link: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(patched_link["title"], "Updated route");
        assert_eq!(
            patched_link["labels"],
            serde_json::json!(["route", "parking"])
        );

        let null_url_patch = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/v1/links/{link_id}"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"url":null}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(null_url_patch).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        let second_link = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/spots/{spot_id}/links"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"url":"https://www.tiktok.com/@hiker/video/42","labels":["video"]}"#,
            ))
            .unwrap();
        let resp = app.clone().oneshot(second_link).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let second_link_id = serde_json::from_slice::<serde_json::Value>(
            &resp.into_body().collect().await.unwrap().to_bytes(),
        )
        .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();

        let dup_patch = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/v1/links/{second_link_id}"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"url":"https://www.wikiloc.com/hiking-trails/ordesa-1"}"#,
            ))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(dup_patch).await.unwrap().status(),
            StatusCode::CONFLICT
        );

        let missing_link_patch = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/v1/links/{}", domain::LinkId::new()))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"title":"Nope"}"#))
            .unwrap();
        assert_eq!(
            app.clone()
                .oneshot(missing_link_patch)
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );

        // Remove second link so downstream assertion of 1 link stays clean
        assert_eq!(
            app.clone()
                .oneshot(
                    Request::builder()
                        .method(Method::DELETE)
                        .uri(format!("/api/v1/links/{second_link_id}"))
                        .body(Body::empty())
                        .unwrap()
                )
                .await
                .unwrap()
                .status(),
            StatusCode::NO_CONTENT
        );

        // Tile router validates inputs (including non-integer path segments as JSON 400) & returns 204 for low-zoom
        let bad_tile = Request::get("/api/v1/tiles/invalid/10/1/1")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(bad_tile).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );
        let non_int_tile = Request::get("/api/v1/tiles/topo/abc/0/0")
            .body(Body::empty())
            .unwrap();
        let non_int_resp = app.clone().oneshot(non_int_tile).await.unwrap();
        assert_eq!(non_int_resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(non_int_resp.headers()["content-type"], "application/json");
        let low_zoom_tile = Request::get("/api/v1/tiles/topo/4/8/5")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(low_zoom_tile).await.unwrap().status(),
            StatusCode::NO_CONTENT
        );

        // Reverse geocode rejects out-of-range coordinates with 400
        let bad_rev = Request::get("/api/v1/reverse-geocode?lat=95&lng=0")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(bad_rev).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );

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

        // Punctuation-only search returns empty items (not all spots)
        let punct_req = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/spots?q=---")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(punct_req).await.unwrap();
        let punct_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert!(punct_body["items"].as_array().unwrap().is_empty());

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
        // Point Photon at an unreachable local discard port so tests never hit live photon.komoot.io.
        let app = build_app(
            AppState::new(
                storage,
                AuthConfig::disabled(),
                Some("http://127.0.0.1:9/api".into()),
            ),
            None,
            None,
        );

        for blocked in [
            "http://127.0.0.1:8080/maps",
            "http://169.254.169.254/latest/meta-data/",
            "https://maps.google.evil.com/?q=42.6,0.1",
            "https://www.google.com:8443/maps",
            "https://evil.example/maps",
        ] {
            let req = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/resolve-url")
                .header("content-type", "application/json")
                .body(Body::from(format!(r#"{{"url":"{blocked}"}}"#)))
                .unwrap();
            let resp = app.clone().oneshot(req).await.unwrap();
            assert_eq!(
                resp.status(),
                StatusCode::BAD_REQUEST,
                "failed for {blocked}"
            );
        }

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
    async fn auth_gate_handles_special_char_token_cookie_logout_rate_limit_and_unknown_routes() {
        let storage = Storage::open_in_memory().unwrap();
        let token = "secret;with,special=chars";
        let auth = AuthConfig::from_token(Some(token.into()), false);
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

        // Unknown /api/* route requires auth (returns 401, not 404)
        assert_eq!(
            app.clone()
                .oneshot(
                    Request::get("/api/v1/nonexistent")
                        .body(Body::empty())
                        .unwrap()
                )
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );

        // Session login with semicolon token produces clean hex cookie (no raw token leaked)
        let login_resp = app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .body(Body::from(format!(r#"{{"token":"{token}"}}"#)))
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
        assert!(!set_cookie.contains("secret;with"));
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

        // Logout clears cookie
        let logout_resp = app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/logout")
                    .header("x-forwarded-proto", "https")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(logout_resp.status(), StatusCode::NO_CONTENT);
        let cleared = logout_resp.headers()["set-cookie"].to_str().unwrap();
        assert!(cleared.contains("Max-Age=0"));
        assert!(cleared.contains("Secure"));

        // Rate limiting triggers 429 after 10 failed logins
        for _ in 0..10 {
            let resp = app
                .clone()
                .oneshot(
                    Request::post("/api/v1/auth/session")
                        .header("content-type", "application/json")
                        .body(Body::from(r#"{"token":"wrong"}"#))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        }
        let limited = app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"token":"wrong"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);

        // Wrong Bearer header also hits 429 once rate-limited (no brute-force bypass on /spots or /auth/status)
        let limited_bearer = app
            .clone()
            .oneshot(
                Request::get("/api/v1/spots")
                    .header("authorization", "Bearer wrong")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(limited_bearer.status(), StatusCode::TOO_MANY_REQUESTS);

        let limited_status = app
            .clone()
            .oneshot(
                Request::get("/api/v1/auth/status")
                    .header("authorization", "Bearer wrong")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(limited_status.status(), StatusCode::TOO_MANY_REQUESTS);

        // Missing header still returns clean 401 without tripping the rate limit
        let unauthed = app
            .clone()
            .oneshot(Request::get("/api/v1/spots").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(unauthed.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn disabled_auth_session_does_not_reflect_cookie() {
        let storage = Storage::open_in_memory().unwrap();
        let app = build_app(
            AppState::new(storage, AuthConfig::disabled(), None),
            None,
            None,
        );
        let resp = app
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"token":"x; Domain=evil.com"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NO_CONTENT);
        assert!(resp.headers().get("set-cookie").is_none());
    }

    #[test]
    fn cors_origin_parser_rejects_wildcard_and_ignores_blank() {
        assert!(parse_cors_origin(None).unwrap().is_none());
        assert!(parse_cors_origin(Some("   ".into())).unwrap().is_none());
        assert!(parse_cors_origin(Some("*".into())).is_err());
        assert!(parse_cors_origin(Some("not-a-url".into())).is_err());
        assert!(
            parse_cors_origin(Some("http://localhost:5173".into()))
                .unwrap()
                .is_some()
        );
    }

    #[tokio::test]
    async fn openapi_spec_exposes_security_schemes_and_all_v0_routes() {
        let json = serde_json::to_value(build_openapi()).unwrap();
        assert!(json["components"]["securitySchemes"]["bearerAuth"].is_object());
        assert!(json["components"]["securitySchemes"]["cookieAuth"].is_object());
        assert!(json["paths"]["/api/v1/config"].is_null());
        for path in [
            "/healthz",
            "/api/v1/auth/status",
            "/api/v1/auth/session",
            "/api/v1/auth/logout",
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
            "/api/v1/reverse-geocode",
            "/api/v1/tiles/{view}/{z}/{x}/{y}",
        ] {
            assert!(
                json["paths"][path].is_object(),
                "missing OpenAPI path {path}"
            );
        }
    }
}
