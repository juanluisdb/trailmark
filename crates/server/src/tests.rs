use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use storage::Storage;
use tower::ServiceExt;

use crate::auth::AuthConfig;
use crate::{AppState, build_app, build_openapi, parse_cors_origin};

fn unauthenticated_app() -> axum::Router {
    let storage = Storage::open_in_memory().unwrap();
    build_app(
        AppState::new(storage, AuthConfig::disabled(), None),
        None,
        None,
    )
}

async fn request(
    app: &axum::Router,
    method: Method,
    uri: impl AsRef<str>,
    body: Option<&str>,
) -> axum::response::Response {
    let mut builder = Request::builder().method(method).uri(uri.as_ref());
    if body.is_some() {
        builder = builder.header("content-type", "application/json");
    }
    app.clone()
        .oneshot(
            builder
                .body(body.map_or_else(Body::empty, |json| Body::from(json.to_owned())))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn json_response(
    response: axum::response::Response,
    status: StatusCode,
) -> serde_json::Value {
    assert_eq!(response.status(), status);
    assert_eq!(response.headers()["content-type"], "application/json");
    serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
}

async fn create_ordesa(app: &axum::Router) -> serde_json::Value {
    let response = request(app, Method::POST, "/api/v1/spots", Some(
        r#"{"title":"Ordesa","location_label":"Aragón, Spain","lat":42.651,"lng":-0.055,"summary":"autumn hike"}"#,
    )).await;
    json_response(response, StatusCode::CREATED).await
}

#[tokio::test]
async fn malformed_json_and_invalid_query_return_validation_errors() {
    let app = unauthenticated_app();

    for (method, path, body) in [
        (Method::POST, "/api/v1/spots", Some("{not-json")),
        (Method::GET, "/api/v1/spots?visited=nope", None),
    ] {
        let error = json_response(
            request(&app, method, path, body).await,
            StatusCode::BAD_REQUEST,
        )
        .await;
        assert_eq!(error["code"], "validation_error", "{path}");
    }
}

#[tokio::test]
async fn spot_patch_validates_coordinates_and_clears_nullable_fields() {
    let app = unauthenticated_app();
    let spot = create_ordesa(&app).await;
    let spot_id = spot["id"].as_str().unwrap();

    assert_eq!(spot["location_label"], "Aragón, Spain");
    let path = format!("/api/v1/spots/{spot_id}");
    for invalid in [r#"{"title":null}"#, r#"{"lat":41.9}"#] {
        let error = json_response(
            request(&app, Method::PATCH, &path, Some(invalid)).await,
            StatusCode::BAD_REQUEST,
        )
        .await;
        assert_eq!(error["code"], "validation_error", "{invalid}");
    }
    let updated = json_response(
        request(
            &app,
            Method::PATCH,
            &path,
            Some(r#"{"title":"Ordesa Valley","summary":null,"lat":41.9,"lng":-1.6}"#),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let detail = json_response(
        request(&app, Method::GET, &path, None).await,
        StatusCode::OK,
    )
    .await;
    for result in [updated, detail] {
        assert_eq!(result["title"], "Ordesa Valley");
        assert_eq!(result["summary"], serde_json::Value::Null);
        assert_eq!(result["location_label"], "Aragón, Spain");
        assert_eq!(result["lat"], 41.9);
        assert_eq!(result["lng"], -1.6);
    }
    assert_eq!(
        request(&app, Method::DELETE, &path, None).await.status(),
        StatusCode::NO_CONTENT
    );
    let missing = json_response(
        request(&app, Method::GET, &path, None).await,
        StatusCode::NOT_FOUND,
    )
    .await;
    assert_eq!(missing["code"], "not_found");
}

#[tokio::test]
async fn link_updates_normalize_labels_and_reject_invalid_or_duplicate_urls() {
    let app = unauthenticated_app();
    let spot = create_ordesa(&app).await;
    let spot_id = spot["id"].as_str().unwrap();
    let collection = format!("/api/v1/spots/{spot_id}/links");
    let link = json_response(request(&app, Method::POST, &collection, Some(
        r#"{"url":"https://www.wikiloc.com/hiking-trails/ordesa-1","title":"Main circular route","labels":["route"," Route "]}"#,
    )).await, StatusCode::CREATED).await;
    assert_eq!(link["kind"], "wikiloc");
    assert_eq!(link["title"], "Main circular route");
    assert_eq!(link["labels"], serde_json::json!(["route"]));
    let link_id = link["id"].as_str().unwrap();
    let link_path = format!("/api/v1/links/{link_id}");

    let updated = json_response(
        request(
            &app,
            Method::PATCH,
            &link_path,
            Some(r#"{"title":"Updated route","labels":["route","parking"]}"#),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(updated["title"], "Updated route");
    assert_eq!(updated["labels"], serde_json::json!(["route", "parking"]));
    let invalid = request(&app, Method::PATCH, &link_path, Some(r#"{"url":null}"#)).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);

    let second = json_response(
        request(
            &app,
            Method::POST,
            collection,
            Some(r#"{"url":"https://www.tiktok.com/@hiker/video/42","labels":["video"]}"#),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    let second_id = second["id"].as_str().unwrap();
    let second_path = format!("/api/v1/links/{second_id}");
    let duplicate = request(
        &app,
        Method::PATCH,
        &second_path,
        Some(r#"{"url":"https://www.wikiloc.com/hiking-trails/ordesa-1"}"#),
    )
    .await;
    assert_eq!(duplicate.status(), StatusCode::CONFLICT);

    assert_eq!(
        request(&app, Method::DELETE, &second_path, None)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let missing = request(
        &app,
        Method::PATCH,
        &second_path,
        Some(r#"{"title":"Nope"}"#),
    )
    .await;
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);

    let detail = json_response(
        request(&app, Method::GET, format!("/api/v1/spots/{spot_id}"), None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(detail["links"], serde_json::json!([updated]));
}

#[tokio::test]
async fn tiles_validate_path_segments_and_skip_low_zoom() {
    let app = unauthenticated_app();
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
}

#[tokio::test]
async fn reverse_geocode_rejects_out_of_range_latitude() {
    let app = unauthenticated_app();
    let bad_rev = Request::get("/api/v1/reverse-geocode?lat=95&lng=0")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        app.clone().oneshot(bad_rev).await.unwrap().status(),
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn list_membership_can_be_attached_replaced_and_removed() {
    let app = unauthenticated_app();
    let spot = create_ordesa(&app).await;
    let spot_id = spot["id"].as_str().unwrap();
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

    let detail_path = format!("/api/v1/spots/{spot_id}");
    let detail = json_response(
        request(&app, Method::GET, &detail_path, None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(detail["list_ids"], serde_json::json!([list_id]));

    let replacement = json_response(
        request(
            &app,
            Method::POST,
            "/api/v1/lists",
            Some(r#"{"name":"Autumn hikes"}"#),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    let replacement_id = replacement["id"].as_str().unwrap();
    let body = serde_json::json!({"list_ids":[replacement_id]}).to_string();
    let replaced = json_response(
        request(
            &app,
            Method::PUT,
            format!("{detail_path}/lists"),
            Some(&body),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(replaced["list_ids"], serde_json::json!([replacement_id]));
    let detail = json_response(
        request(&app, Method::GET, &detail_path, None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(detail["list_ids"], serde_json::json!([replacement_id]));

    let membership_path = format!("/api/v1/lists/{replacement_id}/spots/{spot_id}");
    assert_eq!(
        request(&app, Method::DELETE, membership_path, None)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let detail = json_response(
        request(&app, Method::GET, &detail_path, None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(detail["list_ids"], serde_json::json!([]));
}

#[tokio::test]
async fn visit_lifecycle_persists_changes_and_supports_dateless_visits() {
    let app = unauthenticated_app();
    let spot = create_ordesa(&app).await;
    let spot_id = spot["id"].as_str().unwrap();

    let detail_path = format!("/api/v1/spots/{spot_id}");
    let created = json_response(
        request(
            &app,
            Method::POST,
            format!("{detail_path}/visits"),
            Some(r#"{"visited_on":"2026-10-14","rating":5,"notes":"Golden larches"}"#),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    let visit_id = created["id"].as_str().unwrap();
    let visit_path = format!("/api/v1/visits/{visit_id}");
    let updated = json_response(
        request(
            &app,
            Method::PATCH,
            &visit_path,
            Some(r#"{"rating":null,"notes":"Early snow"}"#),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let detail = json_response(
        request(&app, Method::GET, &detail_path, None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(detail["visits"], serde_json::json!([updated]));
    assert_eq!(updated["notes"], "Early snow");
    assert_eq!(updated["rating"], serde_json::Value::Null);
    assert_eq!(updated["visited_on"], "2026-10-14");

    let visited_list = json_response(
        request(&app, Method::GET, "/api/v1/spots?visited=true", None).await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(visited_list["items"].as_array().unwrap().len(), 1);

    assert_eq!(
        request(&app, Method::DELETE, &visit_path, None)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let quick = json_response(
        request(
            &app,
            Method::POST,
            format!("{detail_path}/visits"),
            Some("{}"),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(quick["visited_on"], serde_json::Value::Null);
    assert_eq!(quick["track_id"], serde_json::Value::Null);

    // Link visit to a GPX track on the same spot, reject invalid/cross-spot track_id, and clear via PATCH.
    let gpx = r#"<?xml version="1.0"?><gpx version="1.1"><trk><name>Loop</name><trkseg><trkpt lat="42.65" lon="-0.05"><ele>1300</ele></trkpt><trkpt lat="42.66" lon="-0.04"><ele>1450</ele></trkpt></trkseg></trk></gpx>"#;
    let upload_req = Request::builder()
        .method(Method::POST)
        .uri(format!("{detail_path}/tracks?filename=loop.gpx"))
        .header("content-type", "application/gpx+xml")
        .body(Body::from(gpx))
        .unwrap();
    let track = json_response(
        app.clone().oneshot(upload_req).await.unwrap(),
        StatusCode::CREATED,
    )
    .await;
    let track_id = track["id"].as_str().unwrap();

    let other_spot = json_response(
        request(
            &app,
            Method::POST,
            "/api/v1/spots",
            Some(r#"{"title":"Other","lat":42.2,"lng":1.7}"#),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    let other_upload_req = Request::builder()
        .method(Method::POST)
        .uri(format!(
            "/api/v1/spots/{}/tracks?filename=other.gpx",
            other_spot["id"].as_str().unwrap()
        ))
        .header("content-type", "application/gpx+xml")
        .body(Body::from(gpx))
        .unwrap();
    let other_track = json_response(
        app.clone().oneshot(other_upload_req).await.unwrap(),
        StatusCode::CREATED,
    )
    .await;
    let other_track_id = other_track["id"].as_str().unwrap();

    let invalid_tid = request(
        &app,
        Method::POST,
        format!("{detail_path}/visits"),
        Some(r#"{"track_id":"not-a-uuid"}"#),
    )
    .await;
    assert_eq!(invalid_tid.status(), StatusCode::BAD_REQUEST);

    let cross_spot = request(
        &app,
        Method::POST,
        format!("{detail_path}/visits"),
        Some(&format!(r#"{{"track_id":"{other_track_id}"}}"#)),
    )
    .await;
    assert_eq!(cross_spot.status(), StatusCode::BAD_REQUEST);

    let linked = json_response(
        request(
            &app,
            Method::POST,
            format!("{detail_path}/visits"),
            Some(&format!(
                r#"{{"visited_on":"2026-10-20","track_id":"{track_id}","notes":"Loop done"}}"#
            )),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(linked["track_id"], track_id);

    let cleared = json_response(
        request(
            &app,
            Method::PATCH,
            format!("/api/v1/visits/{}", linked["id"].as_str().unwrap()),
            Some(r#"{"visited_on":"","track_id":null}"#),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(cleared["visited_on"], serde_json::Value::Null);
    assert_eq!(cleared["track_id"], serde_json::Value::Null);
}

#[tokio::test]
async fn punctuation_only_search_excludes_existing_spots() {
    let app = unauthenticated_app();
    create_ordesa(&app).await;
    let punct_req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/spots?q=---")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(punct_req).await.unwrap();
    let punct_body: serde_json::Value =
        serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert!(punct_body["items"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn unknown_api_route_returns_json_not_found() {
    let app = unauthenticated_app();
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
    assert_eq!(body["status"], "resolved");
    assert_eq!(body["lat"], 42.631);
    assert_eq!(body["lng"], 0.656);
    assert_eq!(body["suggested_title"], "Aneto");

    // Feature-ID-only place URL without coordinates returns 200 needs_location immediately
    // without attempting an outbound fetch to www.google.com.
    let feature_only_url = "https://www.google.com/maps/place/Pine+Refuge,+Valley+Road,+12,+17000+Alpine+Village,+Ridge/data=!4m2!3m1!1s0x1:0x2";
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/resolve-url")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "url": feature_only_url }).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body["status"], "needs_location");
    assert_eq!(body["suggested_title"], "Pine Refuge");
    assert_eq!(
        body["search_query"],
        "Valley Road, 12, 17000 Alpine Village, Ridge"
    );
    assert_eq!(body["resolved_url"], feature_only_url);
}

#[tokio::test]
async fn resolve_url_uses_optional_google_maps_api_and_falls_back_on_error() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use axum::http::HeaderMap;
    use axum::routing::{get, post};
    use axum::{Json, Router};

    use crate::resolve_url::GoogleMapsResolver;

    let fail_google = Arc::new(AtomicBool::new(false));
    let fail_flag = fail_google.clone();

    let mock_google = Router::new()
        .route(
            "/v1:resolveMapsUrls",
            post(
                move |headers: HeaderMap, Json(body): Json<serde_json::Value>| {
                    let fail = fail_flag.clone();
                    async move {
                        assert_eq!(
                            headers.get("x-goog-api-key").and_then(|v| v.to_str().ok()),
                            Some("test-google-key")
                        );
                        assert!(body["urls"][0].as_str().unwrap().contains("Alpine+Village"));
                        if fail.load(Ordering::SeqCst) {
                            return (
                                StatusCode::FORBIDDEN,
                                Json(serde_json::json!({"error": "quota"})),
                            );
                        }
                        (
                            StatusCode::OK,
                            Json(serde_json::json!({
                                "entities": [{ "place": "places/ChIJSyntheticPlaceId12345" }]
                            })),
                        )
                    }
                },
            ),
        )
        .route(
            "/v1/places/ChIJSyntheticPlaceId12345",
            get(|headers: HeaderMap| async move {
                assert_eq!(
                    headers.get("x-goog-api-key").and_then(|v| v.to_str().ok()),
                    Some("test-google-key")
                );
                assert_eq!(
                    headers
                        .get("x-goog-fieldmask")
                        .and_then(|v| v.to_str().ok()),
                    Some("location")
                );
                Json(serde_json::json!({
                    "location": { "latitude": 42.1234, "longitude": 2.5678 }
                }))
            }),
        );

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server_handle = tokio::spawn(async move {
        axum::serve(listener, mock_google).await.unwrap();
    });

    let storage = Storage::open_in_memory().unwrap();
    let resolver = GoogleMapsResolver::with_endpoints("test-google-key".into(), base.clone(), base);
    let app = build_app(
        AppState::new(
            storage,
            AuthConfig::disabled(),
            Some("http://127.0.0.1:9/api".into()),
        )
        .with_google_maps(Some(resolver)),
        None,
        None,
    );

    let feature_only_url = "https://www.google.com/maps/place/Pine+Refuge,+Valley+Road,+12,+17000+Alpine+Village,+Ridge/data=!4m2!3m1!1s0x1:0x2";
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/resolve-url")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "url": feature_only_url }).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body["status"], "resolved");
    assert_eq!(body["lat"], 42.1234);
    assert_eq!(body["lng"], 2.5678);
    assert_eq!(body["suggested_title"], "Pine Refuge");
    assert_eq!(body["resolved_url"], feature_only_url);

    // When Google API fails, gracefully fall back to needs_location instead of 422/500.
    fail_google.store(true, Ordering::SeqCst);
    let req2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/resolve-url")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "url": feature_only_url }).to_string(),
        ))
        .unwrap();
    let resp2 = app.clone().oneshot(req2).await.unwrap();
    assert_eq!(resp2.status(), StatusCode::OK);
    let body2: serde_json::Value =
        serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body2["status"], "needs_location");
    assert_eq!(body2["suggested_title"], "Pine Refuge");
    assert_eq!(
        body2["search_query"],
        "Valley Road, 12, 17000 Alpine Village, Ridge"
    );

    server_handle.abort();
}

#[tokio::test]
async fn public_health_and_auth_status_allow_requests_without_credentials() {
    let storage = Storage::open_in_memory().unwrap();
    let token = "secret;with,special=chars";
    let auth = AuthConfig::from_token(Some(token.into()), false);
    let app = build_app(AppState::new(storage, auth, None), None, None);

    assert_eq!(
        app.clone()
            .oneshot(Request::get("/healthz").body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );

    assert_eq!(
        request(&app, Method::GET, "/api/v1/auth/status", None)
            .await
            .status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn auth_gate_requires_credentials_on_unknown_api_routes() {
    let storage = Storage::open_in_memory().unwrap();
    let token = "secret;with,special=chars";
    let auth = AuthConfig::from_token(Some(token.into()), false);
    let app = build_app(AppState::new(storage, auth, None), None, None);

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

    // /openapi.json is also gated behind auth when auth is enabled
    assert_eq!(
        app.clone()
            .oneshot(Request::get("/openapi.json").body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        app.clone()
            .oneshot(
                Request::get("/openapi.json")
                    .header("authorization", format!("Bearer {token}"))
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
async fn session_login_encodes_special_characters_and_authenticates_cookie() {
    let storage = Storage::open_in_memory().unwrap();
    let token = "secret;with,special=chars";
    let auth = AuthConfig::from_token(Some(token.into()), false);
    let app = build_app(AppState::new(storage, auth, None), None, None);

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
    assert!(set_cookie.contains("Max-Age=2592000"));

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
async fn https_logout_clears_secure_cookie() {
    let storage = Storage::open_in_memory().unwrap();
    let token = "secret;with,special=chars";
    let auth = AuthConfig::from_token(Some(token.into()), false);
    let app = build_app(AppState::new(storage, auth, None), None, None);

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
}

#[tokio::test]
async fn failed_logins_rate_limit_session_and_bearer_but_not_missing_credentials() {
    let storage = Storage::open_in_memory().unwrap();
    let token = "secret;with,special=chars";
    let auth = AuthConfig::from_token(Some(token.into()), false);
    let app = build_app(AppState::new(storage, auth, None), None, None);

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

#[tokio::test]
async fn cloudflare_access_jwt_verifies_claims_handles_rotation_and_isolates_per_ip_limits() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use axum::routing::get;
    use axum::{Json, Router};
    use base64ct::{Base64UrlUnpadded, Encoding};
    use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
    use rand_core::UnwrapErr;
    use rsa::PrivateKey;
    use rsa::pkcs8::EncodePrivateKey;
    use rsa::traits::PublicKeyParts;
    use serde::Serialize;

    use crate::cf_access::{CloudflareAccessConfig, CloudflareAccessVerifier};

    fn trim_be(bytes: &[u8]) -> &[u8] {
        let first_nz = bytes.iter().position(|&b| b != 0).unwrap_or(bytes.len());
        if first_nz == bytes.len() {
            &[0]
        } else {
            &bytes[first_nz..]
        }
    }

    fn make_keypair(kid: &str) -> (EncodingKey, serde_json::Value) {
        let mut rng = UnwrapErr(getrandom::SysRng);
        let priv_key = PrivateKey::new(&mut rng, 2048).unwrap();
        let pub_key = priv_key.to_public_key();
        let pem = priv_key.to_pkcs8_pem(rsa::pkcs8::LineEnding::LF).unwrap();
        let enc = EncodingKey::from_rsa_pem(pem.as_bytes()).unwrap();
        let n_bytes = pub_key.n().to_be_bytes();
        let e_bytes = pub_key.e().to_be_bytes();
        let jwk = serde_json::json!({
            "kty": "RSA",
            "kid": kid,
            "alg": "RS256",
            "use": "sig",
            "n": Base64UrlUnpadded::encode_string(trim_be(&n_bytes)),
            "e": Base64UrlUnpadded::encode_string(trim_be(&e_bytes)),
        });
        (enc, jwk)
    }

    #[derive(Serialize)]
    struct TestClaims<'a> {
        aud: Vec<&'a str>,
        iss: &'a str,
        sub: &'a str,
        exp: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        nbf: Option<u64>,
    }

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let (enc_k1, jwk_k1) = make_keypair("kid-1");
    let (enc_k2, jwk_k2) = make_keypair("kid-2");

    let sign_with_nbf =
        |key: &EncodingKey, kid: Option<&str>, aud: &str, iss: &str, exp: u64, nbf: Option<u64>| {
            let mut header = Header::new(Algorithm::RS256);
            header.kid = kid.map(str::to_string);
            encode(
                &header,
                &TestClaims {
                    aud: vec![aud],
                    iss,
                    sub: "hiker@example.test",
                    exp,
                    nbf,
                },
                key,
            )
            .unwrap()
        };
    let sign = |key: &EncodingKey, kid: &str, aud: &str, iss: &str, exp: u64| {
        sign_with_nbf(key, Some(kid), aud, iss, exp, None)
    };

    let jwks_hits = Arc::new(AtomicUsize::new(0));
    let active_jwks = Arc::new(tokio::sync::RwLock::new(serde_json::json!({
        "keys": [jwk_k1]
    })));
    let hits_route = jwks_hits.clone();
    let jwks_route = active_jwks.clone();

    let mock_cf = Router::new().route(
        "/cdn-cgi/access/certs",
        get(move || {
            let hits = hits_route.clone();
            let jwks = jwks_route.clone();
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                Json(jwks.read().await.clone())
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let jwks_url = format!(
        "http://{}/cdn-cgi/access/certs",
        listener.local_addr().unwrap()
    );
    let server = tokio::spawn(async move {
        axum::serve(listener, mock_cf).await.unwrap();
    });

    let cf_cfg = CloudflareAccessConfig::parse(
        Some("trailmark-test.cloudflareaccess.com".into()),
        Some("aud-trailmark-test".into()),
    )
    .unwrap()
    .unwrap()
    .with_jwks_url(jwks_url.clone());

    let verifier = CloudflareAccessVerifier::new(cf_cfg.clone());
    let auth = AuthConfig::from_token(None, true).with_cf_access(Some(verifier));
    let app = build_app(
        AppState::new(Storage::open_in_memory().unwrap(), auth, None),
        None,
        None,
    );

    let iss = "https://trailmark-test.cloudflareaccess.com";
    let valid_jwt = sign(&enc_k1, "kid-1", "aud-trailmark-test", iss, now + 300);

    // Valid RS256 JWT authenticates protected routes and advertises Access logout URL
    let resp = app
        .clone()
        .oneshot(
            Request::get("/api/v1/spots")
                .header("cf-access-jwt-assertion", &valid_jwt)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(jwks_hits.load(Ordering::SeqCst), 1);

    let status_resp = app
        .clone()
        .oneshot(
            Request::get("/api/v1/auth/status")
                .header("cf-access-jwt-assertion", &valid_jwt)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(status_resp.status(), StatusCode::OK);
    let status_body: serde_json::Value =
        serde_json::from_slice(&status_resp.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    assert_eq!(status_body["auth_required"], true);
    assert_eq!(status_body["authenticated"], true);
    assert_eq!(status_body["token_auth"], false);
    assert_eq!(status_body["logout_url"], "/cdn-cgi/access/logout");

    // Token login endpoint refuses when API_TOKEN is unset and Access is enabled
    let session_resp = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/session")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"token":"anything"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(session_resp.status(), StatusCode::UNAUTHORIZED);

    // Expired, future nbf, missing kid, wrong aud, wrong iss, tampered sig, and HS256 downgrade all fail with 401
    let expired = sign(&enc_k1, "kid-1", "aud-trailmark-test", iss, now - 120);
    let future_nbf = sign_with_nbf(
        &enc_k1,
        Some("kid-1"),
        "aud-trailmark-test",
        iss,
        now + 600,
        Some(now + 300),
    );
    let missing_kid = sign_with_nbf(&enc_k1, None, "aud-trailmark-test", iss, now + 300, None);
    let wrong_aud = sign(&enc_k1, "kid-1", "aud-other-app", iss, now + 300);
    let wrong_iss = sign(
        &enc_k1,
        "kid-1",
        "aud-trailmark-test",
        "https://evil.cloudflareaccess.com",
        now + 300,
    );
    let mut tampered = valid_jwt.clone();
    let last_char = tampered.pop().unwrap();
    tampered.push(if last_char == 'A' { 'B' } else { 'A' });
    let mut hs_header = Header::new(Algorithm::HS256);
    hs_header.kid = Some("kid-1".into());
    let hs_downgrade = encode(
        &hs_header,
        &TestClaims {
            aud: vec!["aud-trailmark-test"],
            iss,
            sub: "attacker",
            exp: now + 300,
            nbf: None,
        },
        &EncodingKey::from_secret(b"not-an-rsa-key").unwrap(),
    )
    .unwrap();

    for bad in [
        &expired,
        &future_nbf,
        &missing_kid,
        &wrong_aud,
        &wrong_iss,
        &tampered,
        &hs_downgrade,
    ] {
        let r = app
            .clone()
            .oneshot(
                Request::get("/api/v1/spots")
                    .header("cf-access-jwt-assertion", bad)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }

    // Unknown kid spam obeys cooldown and does not re-fetch JWKS
    let unknown_kid = sign(&enc_k2, "kid-unknown", "aud-trailmark-test", iss, now + 300);
    for _ in 0..3 {
        let r = app
            .clone()
            .oneshot(
                Request::get("/api/v1/spots")
                    .header("cf-access-jwt-assertion", &unknown_kid)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    assert_eq!(jwks_hits.load(Ordering::SeqCst), 1);

    // Key rotation: when cooldown allows, unknown kid refreshes JWKS and succeeds
    let rotating_verifier =
        CloudflareAccessVerifier::new(cf_cfg).with_refresh_cooldown(Duration::ZERO);
    let rotating_auth = AuthConfig::from_token(Some("local-token".into()), true)
        .with_cf_access(Some(rotating_verifier));
    let rotating_app = build_app(
        AppState::new(Storage::open_in_memory().unwrap(), rotating_auth, None),
        None,
        None,
    );
    assert_eq!(
        rotating_app
            .clone()
            .oneshot(
                Request::get("/api/v1/spots")
                    .header("cf-access-jwt-assertion", &valid_jwt)
                    .body(Body::empty())
                    .unwrap()
            )
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    *active_jwks.write().await = serde_json::json!({ "keys": [jwk_k2] });
    let rotated_jwt = sign(&enc_k2, "kid-2", "aud-trailmark-test", iss, now + 300);
    assert_eq!(
        rotating_app
            .clone()
            .oneshot(
                Request::get("/api/v1/spots")
                    .header("cf-access-jwt-assertion", &rotated_jwt)
                    .body(Body::empty())
                    .unwrap()
            )
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );

    // Per-IP rate limit: 10 bad token logins from IP A lock out IP A, not IP B
    for _ in 0..10 {
        let r = rotating_app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .header("cf-connecting-ip", "198.51.100.1")
                    .body(Body::from(r#"{"token":"wrong"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    let ip_a_limited = rotating_app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/session")
                .header("content-type", "application/json")
                .header("cf-connecting-ip", "198.51.100.1")
                .body(Body::from(r#"{"token":"local-token"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ip_a_limited.status(), StatusCode::TOO_MANY_REQUESTS);

    let ip_b_ok = rotating_app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/session")
                .header("content-type", "application/json")
                .header("cf-connecting-ip", "198.51.100.2")
                .body(Body::from(r#"{"token":"local-token"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ip_b_ok.status(), StatusCode::NO_CONTENT);

    // Without Cloudflare Access enabled, spoofing CF-Connecting-IP does NOT bypass rate limits
    let direct_app = build_app(
        AppState::new(
            Storage::open_in_memory().unwrap(),
            AuthConfig::from_token(Some("direct-token".into()), false),
            None,
        ),
        None,
        None,
    );
    for i in 0..10 {
        let r = direct_app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/session")
                    .header("content-type", "application/json")
                    .header("cf-connecting-ip", format!("198.51.100.{}", i + 10))
                    .body(Body::from(r#"{"token":"wrong"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    let spoof_still_limited = direct_app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/session")
                .header("content-type", "application/json")
                .header("cf-connecting-ip", "198.51.100.99")
                .body(Body::from(r#"{"token":"direct-token"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(spoof_still_limited.status(), StatusCode::TOO_MANY_REQUESTS);

    // ConnectInfo peer IP isolates rate limits even without CF headers, and a public peer_ip
    // cannot spoof CF-Connecting-IP even when Cloudflare Access is enabled.
    let peer_app = build_app(
        AppState::new(
            Storage::open_in_memory().unwrap(),
            AuthConfig::from_token(Some("peer-token".into()), false),
            None,
        ),
        None,
        None,
    );
    let peer_a: std::net::SocketAddr = "203.0.113.10:50000".parse().unwrap();
    let peer_b: std::net::SocketAddr = "203.0.113.11:50001".parse().unwrap();
    for _ in 0..10 {
        let mut req = Request::post("/api/v1/auth/session")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"token":"wrong"}"#))
            .unwrap();
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(peer_a));
        assert_eq!(
            peer_app.clone().oneshot(req).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
    }
    let mut peer_a_req = Request::get("/api/v1/spots")
        .header("authorization", "Bearer peer-token")
        .body(Body::empty())
        .unwrap();
    peer_a_req
        .extensions_mut()
        .insert(axum::extract::ConnectInfo(peer_a));
    assert_eq!(
        peer_app.clone().oneshot(peer_a_req).await.unwrap().status(),
        StatusCode::TOO_MANY_REQUESTS
    );
    let mut peer_b_req = Request::get("/api/v1/spots")
        .header("authorization", "Bearer peer-token")
        .body(Body::empty())
        .unwrap();
    peer_b_req
        .extensions_mut()
        .insert(axum::extract::ConnectInfo(peer_b));
    assert_eq!(
        peer_app.clone().oneshot(peer_b_req).await.unwrap().status(),
        StatusCode::OK
    );

    // Public peer_ip hitting a CF-Access-enabled server cannot spoof CF-Connecting-IP
    let public_peer: std::net::SocketAddr = "203.0.113.55:44321".parse().unwrap();
    for i in 0..10 {
        let mut req = Request::post("/api/v1/auth/session")
            .header("content-type", "application/json")
            .header("cf-connecting-ip", format!("198.51.100.{}", 100 + i))
            .body(Body::from(r#"{"token":"wrong"}"#))
            .unwrap();
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(public_peer));
        assert_eq!(
            rotating_app.clone().oneshot(req).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
    }
    let mut public_check = Request::post("/api/v1/auth/session")
        .header("content-type", "application/json")
        .header("cf-connecting-ip", "198.51.100.200")
        .body(Body::from(r#"{"token":"local-token"}"#))
        .unwrap();
    public_check
        .extensions_mut()
        .insert(axum::extract::ConnectInfo(public_peer));
    assert_eq!(
        rotating_app
            .clone()
            .oneshot(public_check)
            .await
            .unwrap()
            .status(),
        StatusCode::TOO_MANY_REQUESTS
    );

    server.abort();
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
async fn malformed_id_operations_return_documented_json_validation_errors() {
    let app = unauthenticated_app();
    let spec = serde_json::to_value(build_openapi()).unwrap();
    let cases = [
        (Method::GET, "/api/v1/spots/{id}", None),
        (
            Method::PATCH,
            "/api/v1/spots/{id}",
            Some(r#"{"title":"Updated summit"}"#),
        ),
        (Method::DELETE, "/api/v1/spots/{id}", None),
        (
            Method::POST,
            "/api/v1/spots/{id}/links",
            Some(r#"{"url":"https://example.com/trail"}"#),
        ),
        (
            Method::PATCH,
            "/api/v1/links/{link_id}",
            Some(r#"{"title":"Route guide"}"#),
        ),
        (Method::DELETE, "/api/v1/links/{link_id}", None),
        (
            Method::PATCH,
            "/api/v1/lists/{id}",
            Some(r#"{"name":"Weekend hikes"}"#),
        ),
        (Method::DELETE, "/api/v1/lists/{id}", None),
        (
            Method::PUT,
            "/api/v1/spots/{id}/lists",
            Some(r#"{"list_ids":[]}"#),
        ),
        (Method::PUT, "/api/v1/lists/{list_id}/spots/{spot_id}", None),
        (
            Method::DELETE,
            "/api/v1/lists/{list_id}/spots/{spot_id}",
            None,
        ),
        (
            Method::POST,
            "/api/v1/spots/{id}/visits",
            Some(r#"{"visited_on":"2026-02-13","notes":"Snow on the pass"}"#),
        ),
        (
            Method::PATCH,
            "/api/v1/visits/{visit_id}",
            Some(r#"{"notes":"Clear at the summit"}"#),
        ),
        (Method::DELETE, "/api/v1/visits/{visit_id}", None),
        (
            Method::PATCH,
            "/api/v1/tracks/{track_id}",
            Some(r#"{"name":"Ridge"}"#),
        ),
        (Method::DELETE, "/api/v1/tracks/{track_id}", None),
        (Method::GET, "/api/v1/tracks/{track_id}/gpx", None),
    ];

    let mut undocumented = Vec::new();
    for (method, path, body) in cases {
        let uri = [
            "{id}",
            "{list_id}",
            "{spot_id}",
            "{link_id}",
            "{visit_id}",
            "{track_id}",
        ]
        .into_iter()
        .fold(path.to_owned(), |uri, param| {
            uri.replace(param, "invalid-id")
        });
        let operation = format!("{method} {path}");
        let response = request(&app, method.clone(), uri, body).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{operation}");
        let error = json_response(response, StatusCode::BAD_REQUEST).await;
        assert_eq!(error["code"], "validation_error", "{operation}");
        let verb = method.as_str().to_ascii_lowercase();
        let response_schema = &spec["paths"][path][verb]["responses"]["400"]["content"]["application/json"]
            ["schema"]["$ref"];
        if response_schema != "#/components/schemas/ApiErrorBody" {
            undocumented.push(operation);
        }
    }
    assert!(
        undocumented.is_empty(),
        "Missing JSON 400 responses: {undocumented:?}"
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
        "/api/v1/spots/{id}/tracks",
        "/api/v1/tracks/{track_id}",
        "/api/v1/tracks/{track_id}/gpx",
        "/api/v1/gpx/preview",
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
    let dl_schema = &json["paths"]["/api/v1/tracks/{track_id}/gpx"]["get"]["responses"]["200"]["content"]
        ["application/gpx+xml"]["schema"];
    assert_eq!(dl_schema["type"], "string");
    assert_eq!(dl_schema["format"], "binary");
}
