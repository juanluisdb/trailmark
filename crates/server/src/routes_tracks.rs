use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE, HeaderName};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};

use domain::{
    GpxPreview, SpotId, SpotTrack, TrackId, TrackName, parse_gpx, parse_gpx_preview,
    sanitize_gpx_filename,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::{AppBytes, AppJson, AppQuery};

#[derive(ToSchema)]
#[schema(value_type = String, format = Binary)]
#[allow(dead_code)]
struct GpxBinary(Vec<u8>);

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UploadTrackQuery {
    pub name: Option<String>,
    pub filename: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateTrackRequest {
    pub name: String,
}

#[utoipa::path(
    post,
    path = "/api/v1/gpx/preview",
    params(UploadTrackQuery),
    request_body(content = String, content_type = "application/gpx+xml", description = "Raw GPX XML payload (up to 10 MiB)"),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Parsed GPX preview without saving", body = GpxPreview),
        (status = 400, description = "Invalid GPX XML or coordinates", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 413, description = "GPX exceeds 10 MiB limit", body = ApiErrorBody)
    )
)]
pub async fn preview_gpx(
    AppQuery(query): AppQuery<UploadTrackQuery>,
    AppBytes(body): AppBytes,
) -> Result<Json<GpxPreview>, ApiError> {
    let preview = tokio::task::spawn_blocking(move || {
        parse_gpx_preview(&body, query.name.as_deref(), query.filename.as_deref())
    })
    .await
    .map_err(|e| ApiError::internal(format!("GPX parse worker failed: {e}")))??;
    Ok(Json(preview))
}

#[utoipa::path(
    post,
    path = "/api/v1/spots/{id}/tracks",
    params(
        ("id" = SpotId, Path, description = "Spot ID"),
        UploadTrackQuery
    ),
    request_body(content = String, content_type = "application/gpx+xml", description = "Raw GPX XML payload (up to 10 MiB)"),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "GPX track attached", body = SpotTrack),
        (status = 400, description = "Invalid GPX XML or coordinates", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody),
        (status = 409, description = "Duplicate GPX already attached to spot", body = ApiErrorBody),
        (status = 413, description = "GPX exceeds 10 MiB limit", body = ApiErrorBody)
    )
)]
pub async fn create_track(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppQuery(query): AppQuery<UploadTrackQuery>,
    AppBytes(body): AppBytes,
) -> Result<(StatusCode, Json<SpotTrack>), ApiError> {
    let spot_id = SpotId::from_str(&id)?;
    let parsed = tokio::task::spawn_blocking(move || {
        parse_gpx(&body, query.name.as_deref(), query.filename.as_deref())
    })
    .await
    .map_err(|e| ApiError::internal(format!("GPX parse worker failed: {e}")))??;
    let created = state.storage.create_track(spot_id, parsed).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[utoipa::path(
    patch,
    path = "/api/v1/tracks/{track_id}",
    params(("track_id" = TrackId, Path, description = "Track ID")),
    request_body = UpdateTrackRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Track renamed", body = SpotTrack),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Track not found", body = ApiErrorBody)
    )
)]
pub async fn update_track(
    State(state): State<AppState>,
    Path(track_id): Path<String>,
    AppJson(req): AppJson<UpdateTrackRequest>,
) -> Result<Json<SpotTrack>, ApiError> {
    let track_id = TrackId::from_str(&track_id)?;
    let name = TrackName::parse(req.name)?;
    let updated = state.storage.rename_track(track_id, name).await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/tracks/{track_id}",
    params(("track_id" = TrackId, Path, description = "Track ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Track deleted"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Track not found", body = ApiErrorBody)
    )
)]
pub async fn delete_track(
    State(state): State<AppState>,
    Path(track_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let track_id = TrackId::from_str(&track_id)?;
    state.storage.delete_track(track_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    get,
    path = "/api/v1/tracks/{track_id}/gpx",
    params(("track_id" = TrackId, Path, description = "Track ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Original GPX XML file", body = inline(GpxBinary), content_type = "application/gpx+xml"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Track not found", body = ApiErrorBody)
    )
)]
pub async fn download_track_gpx(
    State(state): State<AppState>,
    Path(track_id): Path<String>,
) -> Result<Response, ApiError> {
    let track_id = TrackId::from_str(&track_id)?;
    let (filename, raw) = state.storage.get_track_gpx(track_id).await?;
    let safe_name = sanitize_gpx_filename(&filename);
    let disposition = format!("attachment; filename=\"{safe_name}\"");
    let disposition_val = HeaderValue::from_str(&disposition)
        .map_err(|e| ApiError::internal(format!("invalid disposition header: {e}")))?;

    let mut resp = (StatusCode::OK, raw).into_response();
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/gpx+xml; charset=utf-8"),
    );
    resp.headers_mut()
        .insert(CONTENT_DISPOSITION, disposition_val);
    resp.headers_mut().insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    Ok(resp)
}
