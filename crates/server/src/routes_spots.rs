use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};

use domain::spot::normalize_summary;
use domain::{
    BBox, Coordinates, CreateSpotInput, ListId, ListSpotsFilter, Paginated, PatchField, SpotDetail,
    SpotId, SpotStatus, SpotSummary, SpotTitle, UpdateSpotInput, normalize_location_label,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::{AppJson, AppQuery, deserialize_non_null_opt};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListSpotsQuery {
    /// Bounding box `minLng,minLat,maxLng,maxLat`
    pub bbox: Option<String>,
    pub status: Option<SpotStatus>,
    pub list_id: Option<String>,
    /// Full-text search across spot title, location_label, summary, and private visit notes
    pub q: Option<String>,
    pub limit: Option<u32>,
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSpotRequest {
    pub title: String,
    pub location_label: Option<String>,
    pub lat: f64,
    pub lng: f64,
    #[serde(default)]
    pub status: SpotStatus,
    pub summary: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSpotRequest {
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub title: Option<String>,
    #[serde(default)]
    #[schema(value_type = Option<String>, nullable)]
    pub location_label: PatchField<String>,
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub lat: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub lng: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_non_null_opt")]
    #[schema(nullable = false)]
    pub status: Option<SpotStatus>,
    #[serde(default)]
    #[schema(value_type = Option<String>, nullable)]
    pub summary: PatchField<String>,
}

#[utoipa::path(
    get,
    path = "/api/v1/spots",
    params(ListSpotsQuery),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Paginated list of spots", body = Paginated<SpotSummary>),
        (status = 400, description = "Invalid filter", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody)
    )
)]
pub async fn list_spots(
    State(state): State<AppState>,
    AppQuery(q): AppQuery<ListSpotsQuery>,
) -> Result<Json<Paginated<SpotSummary>>, ApiError> {
    let bbox = q.bbox.as_deref().map(BBox::parse).transpose()?;
    let list_id = q.list_id.as_deref().map(ListId::from_str).transpose()?;
    let cursor = q.cursor.as_deref().map(SpotId::from_str).transpose()?;
    let limit = ListSpotsFilter::normalized_limit(q.limit);

    let page = state
        .storage
        .list_spots(ListSpotsFilter {
            bbox,
            status: q.status,
            list_id,
            query: q.q,
            limit,
            cursor,
        })
        .await?;
    Ok(Json(page))
}

#[utoipa::path(
    post,
    path = "/api/v1/spots",
    request_body = CreateSpotRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "Spot created", body = SpotDetail),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody)
    )
)]
pub async fn create_spot(
    State(state): State<AppState>,
    AppJson(req): AppJson<CreateSpotRequest>,
) -> Result<(StatusCode, Json<SpotDetail>), ApiError> {
    let input = CreateSpotInput {
        title: SpotTitle::parse(req.title)?,
        location_label: normalize_location_label(req.location_label)?,
        coords: Coordinates::new(req.lat, req.lng)?,
        status: req.status,
        summary: normalize_summary(req.summary)?,
    };
    let created = state.storage.create_spot(input).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[utoipa::path(
    get,
    path = "/api/v1/spots/{id}",
    params(("id" = SpotId, Path, description = "Spot ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Spot detail", body = SpotDetail),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody)
    )
)]
pub async fn get_spot(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<SpotDetail>, ApiError> {
    let id = SpotId::from_str(&id)?;
    let detail = state.storage.get_spot(id).await?;
    Ok(Json(detail))
}

#[utoipa::path(
    patch,
    path = "/api/v1/spots/{id}",
    params(("id" = SpotId, Path, description = "Spot ID")),
    request_body = UpdateSpotRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Spot updated", body = SpotDetail),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody)
    )
)]
pub async fn update_spot(
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<UpdateSpotRequest>,
) -> Result<Json<SpotDetail>, ApiError> {
    let id = SpotId::from_str(&id)?;
    let coords = match (req.lat, req.lng) {
        (Some(lat), Some(lng)) => Some(Coordinates::new(lat, lng)?),
        (None, None) => None,
        _ => {
            return Err(ApiError::bad_request(
                "lat and lng must both be provided when updating coordinates",
            ));
        }
    };
    let title = req.title.map(SpotTitle::parse).transpose()?;
    let location_label = match req.location_label {
        PatchField::Missing => PatchField::Missing,
        PatchField::Null => PatchField::Null,
        PatchField::Value(v) => match normalize_location_label(Some(v))? {
            Some(clean) => PatchField::Value(clean),
            None => PatchField::Null,
        },
    };
    let summary = match req.summary {
        PatchField::Missing => PatchField::Missing,
        PatchField::Null => PatchField::Null,
        PatchField::Value(v) => match normalize_summary(Some(v))? {
            Some(clean) => PatchField::Value(clean),
            None => PatchField::Null,
        },
    };
    let updated = state
        .storage
        .update_spot(
            id,
            UpdateSpotInput {
                title,
                location_label,
                coords,
                status: req.status,
                summary,
            },
        )
        .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/spots/{id}",
    params(("id" = SpotId, Path, description = "Spot ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 204, description = "Spot deleted"),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Spot not found", body = ApiErrorBody)
    )
)]
pub async fn delete_spot(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = SpotId::from_str(&id)?;
    state.storage.delete_spot(id).await?;
    Ok(StatusCode::NO_CONTENT)
}
