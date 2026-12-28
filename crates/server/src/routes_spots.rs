use std::str::FromStr;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};

use domain::spot::normalize_summary;
use domain::{
    BBox, Coordinates, CreateLinkInput, CreateSpotInput, ListId, ListSpotsFilter, Paginated,
    PatchField, SpotDetail, SpotId, SpotSummary, SpotTitle, SpotUrl, UpdateSpotInput,
    normalize_labels, normalize_link_title, normalize_location_label,
};

use crate::AppState;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::{AppJson, AppPath, AppQuery, deserialize_non_null_opt};
use crate::routes_links::CreateLinkRequest;
use storage::spot_repo::SpotCreation;
use uuid::Uuid;

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListSpotsQuery {
    /// Bounding box `minLng,minLat,maxLng,maxLat`
    pub bbox: Option<String>,
    pub visited: Option<bool>,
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
    pub summary: Option<String>,
    #[serde(default)]
    pub list_ids: Vec<String>,
    #[serde(default)]
    pub links: Vec<CreateLinkRequest>,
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
            visited: q.visited,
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
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Referenced list not found", body = ApiErrorBody),
        (status = 409, description = "Duplicate link URL", body = ApiErrorBody)
    )
)]
pub async fn create_spot(
    State(state): State<AppState>,
    AppJson(req): AppJson<CreateSpotRequest>,
) -> Result<(StatusCode, Json<SpotDetail>), ApiError> {
    let created = state.storage.create_spot(req.into_input()?).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

impl CreateSpotRequest {
    fn into_input(self) -> Result<CreateSpotInput, ApiError> {
        let mut list_ids = Vec::with_capacity(self.list_ids.len());
        for raw_id in self.list_ids {
            list_ids.push(ListId::from_str(&raw_id)?);
        }
        let mut links = Vec::with_capacity(self.links.len());
        for link in self.links {
            links.push(CreateLinkInput {
                url: SpotUrl::parse(&link.url)?,
                title: normalize_link_title(link.title)?,
                labels: normalize_labels(link.labels)?,
            });
        }
        Ok(CreateSpotInput {
            title: SpotTitle::parse(self.title)?,
            location_label: normalize_location_label(self.location_label)?,
            coords: Coordinates::new(self.lat, self.lng)?,
            summary: normalize_summary(self.summary)?,
            list_ids,
            links,
        })
    }
}

/// Retry the same creation with the same UUID and payload. Replays return the current spot.
#[utoipa::path(
    put,
    path = "/api/v1/spot-creations/{request_id}",
    params(("request_id" = Uuid, Path, description = "Fresh UUID per intentional save, reused on retry")),
    request_body = CreateSpotRequest,
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 201, description = "Spot created", body = SpotDetail),
        (status = 200, description = "Already created", body = SpotDetail),
        (status = 400, description = "Validation error", body = ApiErrorBody),
        (status = 401, description = "Unauthorized", body = ApiErrorBody),
        (status = 404, description = "Referenced list not found", body = ApiErrorBody),
        (status = 409, description = "Different payload, duplicate link, or deleted spot", body = ApiErrorBody),
        (status = 413, description = "Request exceeds 256 KiB", body = ApiErrorBody)
    )
)]
pub async fn create_spot_once(
    State(state): State<AppState>,
    AppPath(request_id): AppPath<Uuid>,
    AppJson(req): AppJson<CreateSpotRequest>,
) -> Result<(StatusCode, Json<SpotDetail>), ApiError> {
    let result = state
        .storage
        .create_spot_once(request_id, req.into_input()?)
        .await?;
    Ok(match result {
        SpotCreation::Created(spot) => (StatusCode::CREATED, Json(spot)),
        SpotCreation::Replayed(spot) => (StatusCode::OK, Json(spot)),
    })
}

#[utoipa::path(
    get,
    path = "/api/v1/spots/{id}",
    params(("id" = SpotId, Path, description = "Spot ID")),
    security(("bearerAuth" = []), ("cookieAuth" = [])),
    responses(
        (status = 200, description = "Spot detail", body = SpotDetail),
        (status = 400, description = "Validation error", body = ApiErrorBody),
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
        (status = 400, description = "Validation error", body = ApiErrorBody),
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
