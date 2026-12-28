use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use server::{AppState, auth::AuthConfig, build_app};
use storage::Storage;
use tower::ServiceExt;
use uuid::Uuid;

fn app(storage: Storage) -> Router {
    build_app(
        AppState::new(storage, AuthConfig::disabled(), None),
        None,
        None,
    )
}

fn spot() -> Value {
    json!({"title":"Ridge", "summary":"Rock face", "lat":42.65, "lng":-0.05})
}

async fn send(app: &Router, method: Method, path: &str, body: Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        },
    )
}

#[tokio::test]
async fn lost_response_replays_after_restart_without_reverting_edits() {
    let key = Uuid::now_v7();
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("journal.db");
    let path = format!("/api/v1/spot-creations/{key}");
    {
        let api = app(Storage::open_file(&db).unwrap());
        let (status, _) = send(&api, Method::PUT, &path, spot()).await;
        assert_eq!(status, StatusCode::CREATED);
    }
    let api = app(Storage::open_file(&db).unwrap());
    let (_, spots) = send(&api, Method::GET, "/api/v1/spots", Value::Null).await;
    let id = spots["items"][0]["id"].as_str().unwrap();
    let (status, _) = send(
        &api,
        Method::PATCH,
        &format!("/api/v1/spots/{id}"),
        json!({"summary":"Revised"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, replay) = send(&api, Method::PUT, &path, spot()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replay["id"], id);
    assert_eq!(replay["summary"], "Revised");
}

#[tokio::test]
async fn simultaneous_creations_share_one_result_but_a_new_intent_is_distinct() {
    let api = app(Storage::open_in_memory().unwrap());
    let path = format!("/api/v1/spot-creations/{}", Uuid::now_v7());
    let (a, b) = tokio::join!(
        send(&api, Method::PUT, &path, spot()),
        send(&api, Method::PUT, &path, spot())
    );
    let mut statuses = [a.0, b.0];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CREATED]);
    assert_eq!(a.1["id"], b.1["id"]);
    let second = format!("/api/v1/spot-creations/{}", Uuid::now_v7());
    let (status, distinct) = send(&api, Method::PUT, &second, spot()).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_ne!(distinct["id"], a.1["id"]);
    let (_, spots) = send(&api, Method::GET, "/api/v1/spots", Value::Null).await;
    assert_eq!(spots["items"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn changed_payload_and_replay_after_deletion_are_conflicts() {
    let api = app(Storage::open_in_memory().unwrap());
    let path = format!("/api/v1/spot-creations/{}", Uuid::now_v7());
    let (status, created) = send(&api, Method::PUT, &path, spot()).await;
    assert_eq!(status, StatusCode::CREATED);
    let mut changed = spot();
    changed["lat"] = json!(40.0);
    assert_eq!(
        send(&api, Method::PUT, &path, changed).await.0,
        StatusCode::CONFLICT
    );
    let url = format!("/api/v1/spots/{}", created["id"].as_str().unwrap());
    assert_eq!(
        send(&api, Method::DELETE, &url, Value::Null).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&api, Method::PUT, &path, spot()).await.0,
        StatusCode::CONFLICT
    );
    let (_, spots) = send(&api, Method::GET, "/api/v1/spots", Value::Null).await;
    assert_eq!(spots["items"], json!([]));
}

#[tokio::test]
async fn invalid_request_id_is_a_documented_validation_error() {
    let api = app(Storage::open_in_memory().unwrap());
    let (status, body) = send(&api, Method::PUT, "/api/v1/spot-creations/invalid", spot()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "validation_error");
    let (_, schema) = send(&api, Method::GET, "/openapi.json", Value::Null).await;
    let responses = &schema["paths"]["/api/v1/spot-creations/{request_id}"]["put"]["responses"];
    for code in ["200", "201", "400", "401", "404", "409"] {
        assert!(
            responses[code].is_object(),
            "missing documented response {code}"
        );
    }
    let post_responses = &schema["paths"]["/api/v1/spots"]["post"]["responses"];
    for code in ["201", "400", "401", "404", "409"] {
        assert!(
            post_responses[code].is_object(),
            "missing documented POST response {code}"
        );
    }
}

#[tokio::test]
async fn coordinate_zero_has_one_identity_regardless_of_sign() {
    let api = app(Storage::open_in_memory().unwrap());
    let path = format!("/api/v1/spot-creations/{}", Uuid::now_v7());
    let input = |lat: f64, lng: f64| json!({"title":"Origin", "lat":lat, "lng":lng});
    let (status, created) = send(&api, Method::PUT, &path, input(-0.0, 0.0)).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, replay) = send(&api, Method::PUT, &path, input(0.0, -0.0)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(created["id"], replay["id"]);
}

#[tokio::test]
async fn oversized_creation_rejects_before_reserving_the_request_id() {
    let api = app(Storage::open_in_memory().unwrap());
    let path = format!("/api/v1/spot-creations/{}", Uuid::now_v7());
    let mut body = spot();
    body["summary"] = json!("x".repeat(256 * 1024));
    let (status, error) = send(&api, Method::PUT, &path, body).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(error["code"], "payload_too_large");
    assert_eq!(
        send(&api, Method::PUT, &path, spot()).await.0,
        StatusCode::CREATED
    );
    let (_, schema) = send(&api, Method::GET, "/openapi.json", Value::Null).await;
    assert_eq!(
        schema["paths"]["/api/v1/spot-creations/{request_id}"]["put"]["responses"]["413"]["content"]
            ["application/json"]["schema"]["$ref"],
        "#/components/schemas/ApiErrorBody"
    );
}

#[tokio::test]
async fn composite_creation_commits_lists_and_links_atomically_and_replays() {
    let api = app(Storage::open_in_memory().unwrap());
    let (list_status, list_a) = send(
        &api,
        Method::POST,
        "/api/v1/lists",
        json!({"name":"Pyrenees"}),
    )
    .await;
    assert_eq!(list_status, StatusCode::CREATED);
    let list_a_id = list_a["id"].as_str().unwrap();

    let (list_b_status, list_b) = send(
        &api,
        Method::POST,
        "/api/v1/lists",
        json!({"name":"Weekends"}),
    )
    .await;
    assert_eq!(list_b_status, StatusCode::CREATED);
    let list_b_id = list_b["id"].as_str().unwrap();

    let key = Uuid::now_v7();
    let path = format!("/api/v1/spot-creations/{key}");
    let payload = json!({
        "title": "Puig Ou",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [list_a_id, list_b_id],
        "links": [
            { "url": "https://www.wikiloc.com/hiking-trails/puig-ou-1", "title": "Main loop", "labels": ["route"] }
        ]
    });

    let (status, created) = send(&api, Method::PUT, &path, payload.clone()).await;
    assert_eq!(status, StatusCode::CREATED);
    let mut created_lists: Vec<&str> = created["list_ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    created_lists.sort();
    let mut expected_lists = vec![list_a_id, list_b_id];
    expected_lists.sort();
    assert_eq!(created_lists, expected_lists);
    assert_eq!(created["links"].as_array().unwrap().len(), 1);
    assert_eq!(created["links"][0]["kind"], "wikiloc");
    assert_eq!(created["links"][0]["labels"], json!(["route"]));

    let (status, replayed) = send(&api, Method::PUT, &path, payload).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replayed["id"], created["id"]);
    assert_eq!(replayed["links"].as_array().unwrap().len(), 1);

    let reordered_deduped = json!({
        "title": "Puig Ou",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [list_b_id, list_a_id, list_b_id],
        "links": [
            { "url": "https://www.wikiloc.com/hiking-trails/puig-ou-1", "title": "Main loop", "labels": ["route"] }
        ]
    });
    let (status, reordered_replay) = send(&api, Method::PUT, &path, reordered_deduped).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reordered_replay["id"], created["id"]);

    let different = json!({
        "title": "Puig Ou",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [],
        "links": []
    });
    assert_eq!(
        send(&api, Method::PUT, &path, different).await.0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn composite_creation_rolls_back_on_missing_list_or_invalid_link() {
    let api = app(Storage::open_in_memory().unwrap());
    let (list_status, list) = send(
        &api,
        Method::POST,
        "/api/v1/lists",
        json!({"name":"Pyrenees"}),
    )
    .await;
    assert_eq!(list_status, StatusCode::CREATED);
    let list_id = list["id"].as_str().unwrap();

    let key = Uuid::now_v7();
    let path = format!("/api/v1/spot-creations/{key}");

    let missing_list = json!({
        "title": "Ghost List Spot",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [list_id, Uuid::now_v7().to_string()]
    });
    assert_eq!(
        send(&api, Method::PUT, &path, missing_list).await.0,
        StatusCode::NOT_FOUND
    );

    let bad_link = json!({
        "title": "Bad Link Spot",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [list_id],
        "links": [{ "url": "ftp://example.com/nope" }]
    });
    assert_eq!(
        send(&api, Method::PUT, &path, bad_link).await.0,
        StatusCode::BAD_REQUEST
    );

    let dup_links = json!({
        "title": "Dup Link Spot",
        "lat": 42.24,
        "lng": 1.70,
        "list_ids": [list_id],
        "links": [
            { "url": "https://example.com/trail" },
            { "url": "https://example.com/trail" }
        ]
    });
    assert_eq!(
        send(&api, Method::PUT, &path, dup_links).await.0,
        StatusCode::CONFLICT
    );

    let (_, spots) = send(&api, Method::GET, "/api/v1/spots", Value::Null).await;
    assert_eq!(spots["items"], json!([]));
    let (_, fts_spots) = send(&api, Method::GET, "/api/v1/spots?q=Dup", Value::Null).await;
    assert_eq!(fts_spots["items"], json!([]));
    let (_, lists) = send(&api, Method::GET, "/api/v1/lists", Value::Null).await;
    assert_eq!(lists["items"][0]["spot_count"], 0);
    assert_eq!(
        send(&api, Method::PUT, &path, spot()).await.0,
        StatusCode::CREATED
    );
}

#[tokio::test]
async fn post_spots_supports_atomic_composite_lists_and_links() {
    let api = app(Storage::open_in_memory().unwrap());
    let (list_status, list) =
        send(&api, Method::POST, "/api/v1/lists", json!({"name":"Alps"})).await;
    assert_eq!(list_status, StatusCode::CREATED);
    let list_id = list["id"].as_str().unwrap();

    let bad = json!({
        "title": "Ghost Post Spot",
        "lat": 46.5,
        "lng": 7.9,
        "list_ids": [Uuid::now_v7().to_string()]
    });
    assert_eq!(
        send(&api, Method::POST, "/api/v1/spots", bad).await.0,
        StatusCode::NOT_FOUND
    );
    let (_, empty_spots) = send(&api, Method::GET, "/api/v1/spots", Value::Null).await;
    assert_eq!(empty_spots["items"], json!([]));

    let good = json!({
        "title": "Eiger Trail",
        "lat": 46.58,
        "lng": 8.0,
        "list_ids": [list_id, list_id],
        "links": [{ "url": "https://example.com/eiger", "labels": ["route"] }]
    });
    let (status, created) = send(&api, Method::POST, "/api/v1/spots", good).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["list_ids"], json!([list_id]));
    assert_eq!(created["links"].as_array().unwrap().len(), 1);
}
