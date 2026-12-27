use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use utoipa::ToSchema;

use domain::{
    CreateLinkInput, LinkId, PatchField, SpotId, SpotLink, SpotUrl, UpdateLinkInput,
    normalize_labels, normalize_link_title,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::{AppJson, deserialize_non_null_opt};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateLinkRequest {
    pub url: String,
    pub title: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateLinkRequest {
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub url: Option<String>,
    #[serde(default)]
    #[schema(value_type = Option<String>, nullable)]
    pub title: PatchField<String>,
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub labels: Option<Vec<String>>,
}

#[utoipa::path(
    post,
    path = "/api/v1/spots/{id}/links",
    params(("id" = SpotId, Path, description = "Spot ID")),
    request_body = CreateLinkRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "Link attached", body = SpotLink),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody),
        (status = 409, description = "Duplicate URL on spot", body = ApiErrorBody)
    )
)]
pub async fn create_link(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<CreateLinkRequest>,
) -> Result<(StatusCode, Json<SpotLink>), ApiError> {
    let spot_id = SpotId::from_str(&id)?;
    let url = SpotUrl::parse(&req.url)?;
    let title = normalize_link_title(req.title)?;
    let labels = normalize_labels(req.labels)?;
    let created = state
        .storage
        .create_link(spot_id, CreateLinkInput { url, title, labels })
        .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[utoipa::path(
    patch,
    path = "/api/v1/links/{link_id}",
    params(("link_id" = LinkId, Path, description = "Link ID")),
    request_body = UpdateLinkRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Link updated", body = SpotLink),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Link not found", body = ApiErrorBody),
        (status = 409, description = "Duplicate URL on spot", body = ApiErrorBody)
    )
)]
pub async fn update_link(
    State(state): State<AppState>,
    Path(link_id): Path<String>,
    AppJson(req): AppJson<UpdateLinkRequest>,
) -> Result<Json<SpotLink>, ApiError> {
    let link_id = LinkId::from_str(&link_id)?;
    let url = req.url.as_deref().map(SpotUrl::parse).transpose()?;
    let title = match req.title {
        PatchField::Missing => PatchField::Missing,
        PatchField::Null => PatchField::Null,
        PatchField::Value(v) => match normalize_link_title(Some(v))? {
            Some(clean) => PatchField::Value(clean),
            None => PatchField::Null,
        },
    };
    let labels = req.labels.map(normalize_labels).transpose()?;
    let updated = state
        .storage
        .update_link(link_id, UpdateLinkInput { url, title, labels })
        .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/links/{link_id}",
    params(("link_id" = LinkId, Path, description = "Link ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Link deleted"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Link not found", body = ApiErrorBody)
    )
)]
pub async fn delete_link(
    State(state): State<AppState>,
    Path(link_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let link_id = LinkId::from_str(&link_id)?;
    state.storage.delete_link(link_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
