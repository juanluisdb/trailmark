use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::Value;
use server::auth::AuthConfig;
use server::{AppState, build_app};
use storage::Storage;
use tower::ServiceExt;

fn test_app(token: Option<&str>) -> axum::Router {
    let storage = Storage::open_in_memory().expect("open in-memory storage");
    let auth = AuthConfig::from_token(token.map(str::to_string), false);
    build_app(AppState::new(storage, auth, None), None, None)
}

async fn json_body(resp: axum::response::Response) -> Value {
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

fn build_large_gpx(points: usize) -> String {
    let mut xml = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1"><trk><name>Big Ridge</name><trkseg>"#,
    );
    for i in 0..points {
        let lat = 42.20 + (i as f64) * 0.00001;
        let lng = 1.70 + (i as f64) * 0.00001;
        let ele = 1200.0 + ((i % 200) as f64) * 3.0;
        xml.push_str(&format!(
            "<trkpt lat=\"{lat:.6}\" lon=\"{lng:.6}\"><ele>{ele:.1}</ele></trkpt>"
        ));
    }
    xml.push_str("</trkseg></trk></gpx>");
    xml
}

#[tokio::test]
async fn tracks_http_lifecycle_auth_limit_and_download_headers() {
    let app = test_app(Some("secret-token"));

    // Create a spot
    let create_spot = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/spots")
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            r#"{"title":"Pedraforca","lat":42.24,"lng":1.70}"#,
        ))
        .unwrap();
    let resp = app.clone().oneshot(create_spot).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let spot = json_body(resp).await;
    let spot_id = spot["id"].as_str().unwrap().to_string();

    // Unauthenticated upload rejected
    let unauth = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/spots/{spot_id}/tracks"))
        .body(Body::from("<gpx/>"))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(unauth).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );

    // Upload >300 KiB GPX succeeds (route-level 10 MiB limit overrides global 256 KiB limit)
    let large_gpx = build_large_gpx(5_000);
    assert!(large_gpx.len() > 300 * 1024);

    let upload = Request::builder()
        .method(Method::POST)
        .uri(format!(
            "/api/v1/spots/{spot_id}/tracks?filename=..%2Fmy%20route.gpx"
        ))
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/gpx+xml")
        .body(Body::from(large_gpx.clone()))
        .unwrap();
    let resp = app.clone().oneshot(upload).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let track = json_body(resp).await;
    let track_id = track["id"].as_str().unwrap().to_string();
    assert_eq!(track["name"].as_str(), Some("Big Ridge"));
    assert_eq!(track["filename"].as_str(), Some("my_route.gpx"));
    assert!(track["preview_coords"].as_array().unwrap().len() <= 80);
    assert!(track["detail_points"].as_array().unwrap().len() <= 450);

    // Duplicate GPX upload returns 409 Conflict
    let dup = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/spots/{spot_id}/tracks"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::from(large_gpx.clone()))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(dup).await.unwrap().status(),
        StatusCode::CONFLICT
    );

    // Non-track JSON routes still enforce global 256 KiB limit
    let oversized_json = format!(
        r#"{{"title":"{}","lat":42.0,"lng":1.7}}"#,
        "x".repeat(300_000)
    );
    let json_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/spots")
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(oversized_json))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(json_req).await.unwrap().status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );

    // Rename track
    let rename = Request::builder()
        .method(Method::PATCH)
        .uri(format!("/api/v1/tracks/{track_id}"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"name":"North Ridge Variant"}"#))
        .unwrap();
    let resp = app.clone().oneshot(rename).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        json_body(resp).await["name"].as_str(),
        Some("North Ridge Variant")
    );

    // Download returns lossless bytes with safe headers
    let dl = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/v1/tracks/{track_id}/gpx"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(dl).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers().get(CONTENT_TYPE).unwrap(),
        "application/gpx+xml; charset=utf-8"
    );
    assert_eq!(
        resp.headers().get(CONTENT_DISPOSITION).unwrap(),
        "attachment; filename=\"my_route.gpx\""
    );
    assert_eq!(
        resp.headers().get("x-content-type-options").unwrap(),
        "nosniff"
    );
    let downloaded = resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(downloaded.as_ref(), large_gpx.as_bytes());

    // Delete track
    let del = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/tracks/{track_id}"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        app.clone().oneshot(del).await.unwrap().status(),
        StatusCode::NO_CONTENT
    );

    // Deleting or downloading missing track returns JSON 404
    let missing_dl = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/v1/tracks/{track_id}/gpx"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(missing_dl).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(json_body(resp).await["code"].as_str(), Some("not_found"));

    // Uploading > 10 MiB GPX returns JSON 413 ApiErrorBody
    let oversized_gpx = vec![b' '; domain::MAX_GPX_BYTES + 1];
    let too_large = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/spots/{spot_id}/tracks"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/gpx+xml")
        .body(Body::from(oversized_gpx))
        .unwrap();
    let resp = app.clone().oneshot(too_large).await.unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert!(
        resp.headers()
            .get(CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("application/json")
    );
    assert_eq!(
        json_body(resp).await["code"].as_str(),
        Some("payload_too_large")
    );

    // Uploading to non-existent spot returns JSON 404
    let missing_spot = domain::SpotId::new();
    let upload_missing = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/spots/{missing_spot}/tracks"))
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::from(
            r#"<gpx version="1.1"><trk><trkseg><trkpt lat="42.0" lon="1.0"/><trkpt lat="42.1" lon="1.1"/></trkseg></trk></gpx>"#,
        ))
        .unwrap();
    let resp = app.clone().oneshot(upload_missing).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(json_body(resp).await["code"].as_str(), Some("not_found"));
}

#[tokio::test]
async fn preview_gpx_returns_stats_without_persisting_and_enforces_limits() {
    let app = test_app(Some("secret-token"));
    let gpx = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <wpt lat="42.2400" lon="1.7030"><ele>1650</ele><name>Parking</name></wpt>
  <trk>
    <name>Puig Ou</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2450" lon="1.7060"><ele>1950</ele></trkpt>
      <trkpt lat="42.2401" lon="1.7031"><ele>1650</ele></trkpt>
    </trkseg>
  </trk>
</gpx>"#;

    let unauth = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/gpx/preview?filename=Puig_Ou.gpx")
        .header(CONTENT_TYPE, "application/gpx+xml")
        .body(Body::from(gpx))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(unauth).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );

    let ok_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/gpx/preview?filename=Puig_Ou.gpx")
        .header(AUTHORIZATION, "Bearer secret-token")
        .header(CONTENT_TYPE, "application/gpx+xml")
        .body(Body::from(gpx))
        .unwrap();
    let resp = app.clone().oneshot(ok_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let preview = json_body(resp).await;
    assert_eq!(preview["name"], "Puig Ou");
    assert_eq!(preview["filename"], "Puig_Ou.gpx");
    assert_eq!(preview["is_loop"], true);
    assert!(preview["distance_m"].as_f64().unwrap() > 1000.0);
    assert!(preview["elevation_gain_m"].as_f64().unwrap() > 250.0);
    assert_eq!(preview["waypoints"].as_array().unwrap().len(), 1);
    assert!(preview["preview_coords"].as_array().unwrap().len() >= 2);

    // Preview does not persist any spot
    let list_req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/spots")
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::empty())
        .unwrap();
    let listed = json_body(app.clone().oneshot(list_req).await.unwrap()).await;
    assert!(listed["items"].as_array().unwrap().is_empty());

    // Invalid XML / DTD returns 400
    let bad_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/gpx/preview")
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::from("<!DOCTYPE gpx><gpx/>"))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(bad_req).await.unwrap().status(),
        StatusCode::BAD_REQUEST
    );

    // Oversized payload returns JSON 413
    let oversized = vec![b' '; domain::MAX_GPX_BYTES + 1];
    let big_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/gpx/preview")
        .header(AUTHORIZATION, "Bearer secret-token")
        .body(Body::from(oversized))
        .unwrap();
    let resp = app.clone().oneshot(big_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(
        json_body(resp).await["code"].as_str(),
        Some("payload_too_large")
    );
}
