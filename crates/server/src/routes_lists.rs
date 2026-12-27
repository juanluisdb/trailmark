use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use domain::{List, ListId, ListName, SpotId};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::AppJson;

#[derive(Debug, Serialize, ToSchema)]
pub struct ListListsResponse {
    pub items: Vec<List>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateListRequest {
    pub name: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateListRequest {
    pub name: String,
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct SetSpotListsPayload {
    pub list_ids: Vec<ListId>,
}

#[utoipa::path(
    get,
    path = "/api/v1/lists",
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "All lists", body = ListListsResponse),
        (status = 401, description = "Unauthorized", body = ApiErrorBody)
    )
)]
pub async fn list_lists(
    State(state): State<AppState>,
) -> Result<Json<ListListsResponse>, ApiError> {
    let items = state.storage.list_lists().await?;
    Ok(Json(ListListsResponse { items }))
}

#[utoipa::path(
    post,
    path = "/api/v1/lists",
    request_body = CreateListRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "List created", body = List),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 409, description = "Duplicate list name", body = ApiErrorBody)
    )
)]
pub async fn create_list(
    State(state): State<AppState>,
    AppJson(req): AppJson<CreateListRequest>,
) -> Result<(StatusCode, Json<List>), ApiError> {
    let name = ListName::parse(req.name)?;
    let created = state.storage.create_list(name).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[utoipa::path(
    patch,
    path = "/api/v1/lists/{id}",
    params(("id" = ListId, Path, description = "List ID")),
    request_body = UpdateListRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "List renamed", body = List),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "List not found", body = ApiErrorBody),
        (status = 409, description = "Duplicate list name", body = ApiErrorBody)
    )
)]
pub async fn update_list(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<UpdateListRequest>,
) -> Result<Json<List>, ApiError> {
    let id = ListId::from_str(&id)?;
    let name = ListName::parse(req.name)?;
    let updated = state.storage.rename_list(id, name).await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/lists/{id}",
    params(("id" = ListId, Path, description = "List ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "List deleted"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "List not found", body = ApiErrorBody)
    )
)]
pub async fn delete_list(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = ListId::from_str(&id)?;
    state.storage.delete_list(id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    put,
    path = "/api/v1/spots/{id}/lists",
    params(("id" = SpotId, Path, description = "Spot ID")),
    request_body = SetSpotListsPayload,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Spot list memberships replaced", body = SetSpotListsPayload),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot or list not found", body = ApiErrorBody)
    )
)]
pub async fn set_spot_lists(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<SetSpotListsPayload>,
) -> Result<Json<SetSpotListsPayload>, ApiError> {
    let spot_id = SpotId::from_str(&id)?;
    let list_ids = state.storage.set_spot_lists(spot_id, req.list_ids).await?;
    Ok(Json(SetSpotListsPayload { list_ids }))
}

#[utoipa::path(
    put,
    path = "/api/v1/lists/{list_id}/spots/{spot_id}",
    params(
        ("list_id" = ListId, Path, description = "List ID"),
        ("spot_id" = SpotId, Path, description = "Spot ID")
    ),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Spot added to list"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot or list not found", body = ApiErrorBody)
    )
)]
pub async fn add_spot_to_list(
    State(state): State<AppState>,
    Path((list_id, spot_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let list_id = ListId::from_str(&list_id)?;
    let spot_id = SpotId::from_str(&spot_id)?;
    state.storage.add_spot_to_list(list_id, spot_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/lists/{list_id}/spots/{spot_id}",
    params(
        ("list_id" = ListId, Path, description = "List ID"),
        ("spot_id" = SpotId, Path, description = "Spot ID")
    ),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Spot removed from list"),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "List not found", body = ApiErrorBody)
    )
)]
pub async fn remove_spot_from_list(
    State(state): State<AppState>,
    Path((list_id, spot_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let list_id = ListId::from_str(&list_id)?;
    let spot_id = SpotId::from_str(&spot_id)?;
    state
        .storage
        .remove_spot_from_list(list_id, spot_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
