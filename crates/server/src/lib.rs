use std::path::PathBuf;

use axum::extract::DefaultBodyLimit;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use storage::Storage;
use tower_http::services::{ServeDir, ServeFile};
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

pub mod error;
pub mod routes_spots;

use crate::error::ApiError;

pub const MAX_BODY_BYTES: usize = 256 * 1024;

#[derive(Clone)]
pub struct AppState {
    pub storage: Storage,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: &'static str,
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

pub fn build_openapi() -> utoipa::openapi::OpenApi {
    let (_, api) = api_router_parts();
    api
}

fn api_router_parts() -> (Router<AppState>, utoipa::openapi::OpenApi) {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(healthz))
        .routes(routes!(routes_spots::list_spots, routes_spots::create_spot))
        .routes(routes!(
            routes_spots::get_spot,
            routes_spots::update_spot,
            routes_spots::delete_spot
        ))
        .split_for_parts()
}

pub fn build_app(state: AppState, web_dir: Option<PathBuf>) -> Router {
    let (api_router, openapi) = api_router_parts();
    let openapi_json = serde_json::to_string_pretty(&openapi).unwrap_or_else(|_| "{}".into());

    let app = api_router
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
        .route("/api/{*rest}", axum::routing::any(|| async { ApiError::not_found("endpoint not found") }))
        .with_state(state)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES));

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

    use crate::{AppState, build_app, build_openapi};

    #[tokio::test]
    async fn spots_http_crud_and_unknown_api_route_returns_json_404() {
        let storage = Storage::open_in_memory().unwrap();
        let app = build_app(AppState { storage }, None);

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
        let id = body["id"].as_str().unwrap();

        let bad_coords = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/spots")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"title":"Bad","lat":91.0,"lng":0.0}"#))
            .unwrap();
        let resp = app.clone().oneshot(bad_coords).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

        let list_req = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/spots?bbox=-1,42,1,43")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(list_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let list_body: serde_json::Value =
            serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(list_body["items"].as_array().unwrap().len(), 1);
        assert_eq!(list_body["items"][0]["id"], id);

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
    async fn openapi_spec_contains_spots_routes() {
        let spec = build_openapi();
        let json = serde_json::to_value(&spec).unwrap();
        assert!(json["paths"]["/api/v1/spots"]["get"].is_object());
        assert!(json["paths"]["/api/v1/spots"]["post"].is_object());
        assert!(json["paths"]["/api/v1/spots/{id}"]["patch"].is_object());
    }
}
