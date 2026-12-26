use std::net::SocketAddr;

use axum::Json;
use axum::extract::{Request, State};
use axum::http::header::{AUTHORIZATION, COOKIE, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use utoipa::ToSchema;

use crate::AppState;
use crate::error::ApiError;

pub const SESSION_COOKIE_NAME: &str = "trailmark_session";

#[derive(Clone, Default)]
pub struct AuthConfig {
    token_hash: Option<[u8; 32]>,
    cookie_secure: bool,
}

impl AuthConfig {
    pub fn disabled() -> Self {
        Self {
            token_hash: None,
            cookie_secure: false,
        }
    }

    pub fn from_token(token: Option<String>, cookie_secure: bool) -> Self {
        let token_hash = token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .map(|t| sha256_bytes(t.as_bytes()));
        Self {
            token_hash,
            cookie_secure,
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.token_hash.is_some()
    }

    pub fn verify(&self, candidate: &str) -> bool {
        let Some(expected) = self.token_hash else {
            return true;
        };
        let actual = sha256_bytes(candidate.as_bytes());
        bool::from(actual.ct_eq(&expected))
    }

    pub fn is_request_authenticated(&self, headers: &HeaderMap) -> bool {
        if !self.is_enabled() {
            return true;
        }
        if let Some(bearer) = extract_bearer(headers)
            && self.verify(bearer)
        {
            return true;
        }
        if let Some(cookie_token) = extract_session_cookie(headers)
            && self.verify(cookie_token)
        {
            return true;
        }
        false
    }
}

pub fn validate_bind_security(
    bind: SocketAddr,
    auth_enabled: bool,
    allow_unauthenticated: bool,
) -> Result<(), String> {
    if !bind.ip().is_loopback() && !auth_enabled && !allow_unauthenticated {
        return Err(format!(
            "refusing to bind non-loopback address {bind} without API_TOKEN (set API_TOKEN or explicitly set ALLOW_UNAUTHENTICATED=true)"
        ));
    }
    Ok(())
}

fn sha256_bytes(input: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(input);
    hasher.finalize().into()
}

fn extract_bearer(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(AUTHORIZATION)?.to_str().ok()?;
    raw.strip_prefix("Bearer ").map(str::trim)
}

fn extract_session_cookie(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
            return Some(val);
        }
    }
    None
}

pub async fn require_auth(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if !state.auth.is_request_authenticated(req.headers()) {
        return Err(ApiError::unauthorized());
    }
    Ok(next.run(req).await)
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuthStatusResponse {
    pub auth_required: bool,
    pub authenticated: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSessionRequest {
    pub token: String,
}

#[utoipa::path(
    get,
    path = "/api/v1/auth/status",
    responses((status = 200, description = "Auth status", body = AuthStatusResponse))
)]
pub async fn auth_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Json<AuthStatusResponse> {
    Json(AuthStatusResponse {
        auth_required: state.auth.is_enabled(),
        authenticated: state.auth.is_request_authenticated(&headers),
    })
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/session",
    request_body = CreateSessionRequest,
    responses(
        (status = 204, description = "Session cookie established"),
        (status = 401, description = "Invalid token")
    )
)]
pub async fn create_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateSessionRequest>,
) -> Result<Response, ApiError> {
    let token = req.token.trim();
    if !state.auth.verify(token) {
        return Err(ApiError::unauthorized());
    }
    let is_https = state.auth.cookie_secure
        || headers
            .get("x-forwarded-proto")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.eq_ignore_ascii_case("https"));
    let secure_attr = if is_https { "; Secure" } else { "" };
    let cookie = format!(
        "{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Strict{secure_attr}"
    );
    let mut resp = StatusCode::NO_CONTENT.into_response();
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().insert(SET_COOKIE, val);
    }
    Ok(resp)
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/logout",
    responses((status = 204, description = "Session cookie cleared"))
)]
pub async fn logout() -> Response {
    let cookie = format!("{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    let mut resp = StatusCode::NO_CONTENT.into_response();
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().insert(SET_COOKIE, val);
    }
    resp
}

#[cfg(test)]
mod tests {
    use std::net::SocketAddr;

    use super::{AuthConfig, validate_bind_security};

    #[test]
    fn non_loopback_bind_requires_token_or_explicit_override() {
        let public: SocketAddr = "0.0.0.0:8080".parse().unwrap();
        let local: SocketAddr = "127.0.0.1:8080".parse().unwrap();

        assert!(validate_bind_security(public, false, false).is_err());
        assert!(validate_bind_security(public, true, false).is_ok());
        assert!(validate_bind_security(public, false, true).is_ok());
        assert!(validate_bind_security(local, false, false).is_ok());
    }

    #[test]
    fn auth_config_verifies_exact_token() {
        let cfg = AuthConfig::from_token(Some("super-secret-token".into()), false);
        assert!(cfg.verify("super-secret-token"));
        assert!(!cfg.verify("super-secret"));
        assert!(!cfg.verify("wrong"));
    }
}
