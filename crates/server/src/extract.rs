use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, JsonRejection, PathRejection, QueryRejection};
use axum::extract::{FromRequest, FromRequestParts, Json, Path, Query, Request};
use axum::http::request::Parts;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};

use crate::error::ApiError;

/// JSON extractor that always returns `ApiErrorBody` JSON instead of Axum's `text/plain` rejections.
pub struct AppJson<T>(pub T);

impl<S, T> FromRequest<S> for AppJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(val)) => Ok(Self(val)),
            Err(JsonRejection::BytesRejection(err)) => {
                if err.status() == axum::http::StatusCode::PAYLOAD_TOO_LARGE {
                    Err(ApiError::payload_too_large(
                        "request body exceeds 256 KiB limit",
                    ))
                } else {
                    Err(ApiError::bad_request(err.body_text()))
                }
            }
            Err(err) => Err(ApiError::bad_request(err.body_text())),
        }
    }
}

/// Query extractor that always returns `ApiErrorBody` JSON on invalid parameters.
pub struct AppQuery<T>(pub T);

impl<S, T> FromRequestParts<S> for AppQuery<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        match Query::<T>::from_request_parts(parts, state).await {
            Ok(Query(val)) => Ok(Self(val)),
            Err(QueryRejection::FailedToDeserializeQueryString(err)) => {
                Err(ApiError::bad_request(err.body_text()))
            }
            Err(err) => Err(ApiError::bad_request(err.body_text())),
        }
    }
}

/// Path extractor that always returns `ApiErrorBody` JSON on invalid path segments.
pub struct AppPath<T>(pub T);

impl<S, T> FromRequestParts<S> for AppPath<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Send,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        match Path::<T>::from_request_parts(parts, state).await {
            Ok(Path(val)) => Ok(Self(val)),
            Err(PathRejection::FailedToDeserializePathParams(err)) => {
                Err(ApiError::bad_request(err.body_text()))
            }
            Err(err) => Err(ApiError::bad_request(err.body_text())),
        }
    }
}

/// Raw bytes extractor that always returns `ApiErrorBody` JSON instead of Axum's `text/plain` rejections.
pub struct AppBytes(pub Bytes);

impl<S> FromRequest<S> for AppBytes
where
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Bytes::from_request(req, state).await {
            Ok(bytes) => Ok(Self(bytes)),
            Err(err) => Err(map_bytes_rejection(err)),
        }
    }
}

fn map_bytes_rejection(err: BytesRejection) -> ApiError {
    if err.status() == axum::http::StatusCode::PAYLOAD_TOO_LARGE {
        ApiError::payload_too_large("GPX file exceeds maximum size of 10 MiB")
    } else {
        ApiError::bad_request(err.body_text())
    }
}

/// Deserializes an optional PATCH field that rejects explicit JSON `null` (must be omitted or a valid `T`).
pub fn deserialize_non_null_opt<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}
