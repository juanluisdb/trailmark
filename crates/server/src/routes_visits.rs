use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use utoipa::ToSchema;

use domain::{
    CreateVisitInput, PatchField, Rating, SpotId, UpdateVisitInput, Visit, VisitDate, VisitId,
    normalize_visit_notes,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::{AppJson, deserialize_non_null_opt};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateVisitRequest {
    /// Calendar date `YYYY-MM-DD`
    pub visited_on: String,
    #[schema(minimum = 1, maximum = 5)]
    pub rating: Option<u8>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateVisitRequest {
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub visited_on: Option<String>,
    #[serde(default)]
    #[schema(value_type = Option<u8>, nullable, minimum = 1, maximum = 5)]
    pub rating: PatchField<u8>,
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub notes: Option<String>,
}

#[utoipa::path(
    post,
    path = "/api/v1/spots/{id}/visits",
    params(("id" = SpotId, Path, description = "Spot ID")),
    request_body = CreateVisitRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "Visit logged (promotes want_to_go -> done)", body = Visit),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody)
    )
)]
pub async fn create_visit(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<CreateVisitRequest>,
) -> Result<(StatusCode, Json<Visit>), ApiError> {
    let spot_id = SpotId::from_str(&id)?;
    let visited_on = VisitDate::parse(&req.visited_on)?;
    let rating = req.rating.map(Rating::new).transpose()?;
    let notes = normalize_visit_notes(req.notes)?;
    let created = state
        .storage
        .create_visit(
            spot_id,
            CreateVisitInput {
                visited_on,
                rating,
                notes,
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[utoipa::path(
    patch,
    path = "/api/v1/visits/{visit_id}",
    params(("visit_id" = VisitId, Path, description = "Visit ID")),
    request_body = UpdateVisitRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Visit updated", body = Visit),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Visit not found", body = ApiErrorBody)
    )
)]
pub async fn update_visit(
    State(state): State<AppState>,
    Path(visit_id): Path<String>,
    AppJson(req): AppJson<UpdateVisitRequest>,
) -> Result<Json<Visit>, ApiError> {
    let visit_id = VisitId::from_str(&visit_id)?;
    let visited_on = req
        .visited_on
        .as_deref()
        .map(VisitDate::parse)
        .transpose()?;
    let rating = match req.rating {
        PatchField::Missing => PatchField::Missing,
        PatchField::Null => PatchField::Null,
        PatchField::Value(v) => PatchField::Value(Rating::new(v)?),
    };
    let notes = req.notes.map(normalize_visit_notes).transpose()?;
    let updated = state
        .storage
        .update_visit(
            visit_id,
            UpdateVisitInput {
                visited_on,
                rating,
                notes,
            },
        )
        .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/visits/{visit_id}",
    params(("visit_id" = VisitId, Path, description = "Visit ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Visit deleted"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Visit not found", body = ApiErrorBody)
    )
)]
pub async fn delete_visit(
    State(state): State<AppState>,
    Path(visit_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let visit_id = VisitId::from_str(&visit_id)?;
    state.storage.delete_visit(visit_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
