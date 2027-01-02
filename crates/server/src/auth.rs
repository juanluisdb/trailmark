use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::header::{AUTHORIZATION, COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::sync::Mutex;
use utoipa::ToSchema;

use crate::AppState;
use crate::cf_access::CloudflareAccessVerifier;
use crate::error::{ApiError, ApiErrorBody};
use crate::extract::AppJson;

pub const SESSION_COOKIE_NAME: &str = "trailmark_session";
pub const CF_ACCESS_JWT_HEADER: &str = "cf-access-jwt-assertion";
pub const CF_ACCESS_LOGOUT_URL: &str = "/cdn-cgi/access/logout";
const SESSION_DOMAIN_PREFIX: &[u8] = b"trailmark-session-v1:";
const SESSION_MAX_AGE_SECS: u64 = 30 * 24 * 60 * 60;
const AUTH_WINDOW: Duration = Duration::from_secs(60);
const MAX_FAILED_ATTEMPTS: usize = 10;
const MAX_TRACKED_CLIENTS: usize = 1024;

#[derive(Clone)]
pub struct AuthConfig {
    bearer_hash: Option<[u8; 32]>,
    session_cookie_hex: Option<String>,
    session_cookie_hash: Option<[u8; 32]>,
    cookie_secure: bool,
    cf_access: Option<CloudflareAccessVerifier>,
    failed_attempts: Arc<Mutex<HashMap<String, VecDeque<Instant>>>>,
}

impl Default for AuthConfig {
    fn default() -> Self {
        Self::disabled()
    }
}

impl AuthConfig {
    pub fn disabled() -> Self {
        Self {
            bearer_hash: None,
            session_cookie_hex: None,
            session_cookie_hash: None,
            cookie_secure: false,
            cf_access: None,
            failed_attempts: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn from_token(token: Option<String>, cookie_secure: bool) -> Self {
        let trimmed = token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());

        match trimmed {
            None => Self {
                cookie_secure,
                ..Self::disabled()
            },
            Some(t) => {
                let bearer_hash = sha256_bytes(t.as_bytes());
                let session_digest = derive_session_digest(t.as_bytes());
                let session_hex = encode_hex(&session_digest);
                let session_cookie_hash = sha256_bytes(session_hex.as_bytes());
                Self {
                    bearer_hash: Some(bearer_hash),
                    session_cookie_hex: Some(session_hex),
                    session_cookie_hash: Some(session_cookie_hash),
                    cookie_secure,
                    cf_access: None,
                    failed_attempts: Arc::new(Mutex::new(HashMap::new())),
                }
            }
        }
    }

    pub fn with_cf_access(mut self, verifier: Option<CloudflareAccessVerifier>) -> Self {
        self.cf_access = verifier;
        self
    }

    pub fn is_enabled(&self) -> bool {
        self.bearer_hash.is_some() || self.cf_access.is_some()
    }

    pub fn has_token_auth(&self) -> bool {
        self.bearer_hash.is_some()
    }

    pub fn has_cf_access(&self) -> bool {
        self.cf_access.is_some()
    }

    pub fn verify_bearer(&self, candidate: &str) -> bool {
        let Some(expected) = self.bearer_hash else {
            return false;
        };
        let actual = sha256_bytes(candidate.as_bytes());
        bool::from(actual.ct_eq(&expected))
    }

    fn verify_session_cookie(&self, candidate: &str) -> bool {
        let Some(expected) = self.session_cookie_hash else {
            return false;
        };
        let actual = sha256_bytes(candidate.as_bytes());
        bool::from(actual.ct_eq(&expected))
    }

    async fn verify_cf_access(&self, headers: &HeaderMap) -> bool {
        let Some(verifier) = self.cf_access.as_ref() else {
            return false;
        };
        let Some(jwt) = extract_cf_access_jwt(headers) else {
            return false;
        };
        verifier.verify_jwt(jwt).await
    }

    async fn is_rate_limited(&self, client_key: &str) -> bool {
        let mut map = self.failed_attempts.lock().await;
        let Some(attempts) = map.get_mut(client_key) else {
            return false;
        };
        prune_attempts(attempts);
        if attempts.is_empty() {
            map.remove(client_key);
            return false;
        }
        attempts.len() >= MAX_FAILED_ATTEMPTS
    }

    async fn record_failure(&self, client_key: &str) {
        let mut map = self.failed_attempts.lock().await;
        if map.len() >= MAX_TRACKED_CLIENTS && !map.contains_key(client_key) {
            map.retain(|_, attempts| {
                prune_attempts(attempts);
                !attempts.is_empty()
            });
            if map.len() >= MAX_TRACKED_CLIENTS
                && let Some(oldest_key) = map
                    .iter()
                    .min_by_key(|(_, attempts)| attempts.back().copied())
                    .map(|(k, _)| k.clone())
            {
                map.remove(&oldest_key);
            }
        }
        let attempts = map.entry(client_key.to_string()).or_default();
        prune_attempts(attempts);
        attempts.push_back(Instant::now());
    }
}

fn prune_attempts(attempts: &mut VecDeque<Instant>) {
    while let Some(front) = attempts.front() {
        if front.elapsed() >= AUTH_WINDOW {
            attempts.pop_front();
        } else {
            break;
        }
    }
}

fn is_local_proxy_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private(),
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return mapped.is_loopback() || mapped.is_private();
            }
            v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00
        }
    }
}

fn extract_client_key(auth: &AuthConfig, headers: &HeaderMap, peer_ip: Option<IpAddr>) -> String {
    // Trust CF-Connecting-IP only when Cloudflare Access is enabled and the socket peer
    // is a local tunnel/proxy (loopback or private bridge). Deployments with CF_ACCESS_*
    // should still block direct LAN access to the origin port.
    if auth.has_cf_access()
        && peer_ip.is_none_or(is_local_proxy_ip)
        && let Some(cf_ip) = headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|v| !v.is_empty() && v.parse::<IpAddr>().is_ok())
    {
        return format!("cf:{cf_ip}");
    }
    peer_ip
        .map(|ip| ip.to_string())
        .unwrap_or_else(|| "direct".to_string())
}

pub fn validate_bind_security(
    bind: SocketAddr,
    auth_enabled: bool,
    allow_unauthenticated: bool,
) -> Result<(), String> {
    if !bind.ip().is_loopback() && !auth_enabled && !allow_unauthenticated {
        return Err(format!(
            "refusing to bind non-loopback address {bind} without API_TOKEN or CF_ACCESS_AUD (configure auth or explicitly set ALLOW_UNAUTHENTICATED=true)"
        ));
    }
    Ok(())
}

fn sha256_bytes(input: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(input);
    hasher.finalize().into()
}

fn derive_session_digest(token: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(SESSION_DOMAIN_PREFIX);
    hasher.update(token);
    hasher.finalize().into()
}

fn encode_hex(bytes: &[u8; 32]) -> String {
    let mut out = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn extract_bearer(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(AUTHORIZATION)?.to_str().ok()?;
    raw.strip_prefix("Bearer ").map(str::trim)
}

fn extract_cf_access_jwt(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(CF_ACCESS_JWT_HEADER)?
        .to_str()
        .ok()
        .map(str::trim)
        .filter(|v| !v.is_empty())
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

fn should_mark_secure(auth: &AuthConfig, headers: &HeaderMap) -> bool {
    auth.cookie_secure
        || headers
            .get("x-forwarded-proto")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.eq_ignore_ascii_case("https"))
}

pub async fn require_auth(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if !state.auth.is_enabled() {
        return Ok(next.run(req).await);
    }

    if state.auth.verify_cf_access(req.headers()).await {
        return Ok(next.run(req).await);
    }

    if state.auth.has_token_auth() {
        if let Some(cookie_token) = extract_session_cookie(req.headers())
            && state.auth.verify_session_cookie(cookie_token)
        {
            return Ok(next.run(req).await);
        }

        if let Some(bearer) = extract_bearer(req.headers()) {
            let peer_ip = req
                .extensions()
                .get::<ConnectInfo<SocketAddr>>()
                .map(|ci| ci.0.ip());
            let client_key = extract_client_key(&state.auth, req.headers(), peer_ip);
            if state.auth.is_rate_limited(&client_key).await {
                return Err(ApiError::too_many_requests());
            }
            if state.auth.verify_bearer(bearer) {
                return Ok(next.run(req).await);
            }
            state.auth.record_failure(&client_key).await;
            return Err(ApiError::unauthorized());
        }
    }

    Err(ApiError::unauthorized())
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuthStatusResponse {
    pub auth_required: bool,
    pub authenticated: bool,
    pub token_auth: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logout_url: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSessionRequest {
    pub token: String,
}

pub struct PeerIp(pub Option<IpAddr>);

impl<S: Send + Sync> FromRequestParts<S> for PeerIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let ip = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ci| ci.0.ip());
        Ok(Self(ip))
    }
}

#[utoipa::path(
    get,
    path = "/api/v1/auth/status",
    responses(
        (status = 200, description = "Auth status", body = AuthStatusResponse),
        (status = 429, description = "Too many failed attempts", body = ApiErrorBody)
    )
)]
pub async fn auth_status(
    State(state): State<AppState>,
    PeerIp(peer_ip): PeerIp,
    headers: HeaderMap,
) -> Result<Json<AuthStatusResponse>, ApiError> {
    let token_auth = state.auth.has_token_auth();
    if !state.auth.is_enabled() {
        return Ok(Json(AuthStatusResponse {
            auth_required: false,
            authenticated: true,
            token_auth: false,
            logout_url: None,
        }));
    }

    if state.auth.verify_cf_access(&headers).await {
        return Ok(Json(AuthStatusResponse {
            auth_required: true,
            authenticated: true,
            token_auth,
            logout_url: Some(CF_ACCESS_LOGOUT_URL.to_string()),
        }));
    }

    if token_auth {
        if let Some(cookie_token) = extract_session_cookie(&headers)
            && state.auth.verify_session_cookie(cookie_token)
        {
            return Ok(Json(AuthStatusResponse {
                auth_required: true,
                authenticated: true,
                token_auth: true,
                logout_url: None,
            }));
        }

        if let Some(bearer) = extract_bearer(&headers) {
            let client_key = extract_client_key(&state.auth, &headers, peer_ip);
            if state.auth.is_rate_limited(&client_key).await {
                return Err(ApiError::too_many_requests());
            }
            if state.auth.verify_bearer(bearer) {
                return Ok(Json(AuthStatusResponse {
                    auth_required: true,
                    authenticated: true,
                    token_auth: true,
                    logout_url: None,
                }));
            }
            state.auth.record_failure(&client_key).await;
        }
    }

    Ok(Json(AuthStatusResponse {
        auth_required: true,
        authenticated: false,
        token_auth,
        logout_url: None,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/session",
    request_body = CreateSessionRequest,
    responses(
        (status = 204, description = "Session cookie established"),
        (status = 400, description = "Invalid request", body = ApiErrorBody),
        (status = 401, description = "Invalid token", body = ApiErrorBody),
        (status = 429, description = "Too many failed attempts", body = ApiErrorBody)
    )
)]
pub async fn create_session(
    State(state): State<AppState>,
    PeerIp(peer_ip): PeerIp,
    headers: HeaderMap,
    AppJson(req): AppJson<CreateSessionRequest>,
) -> Result<Response, ApiError> {
    if !state.auth.is_enabled() {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let Some(session_hex) = state.auth.session_cookie_hex.as_deref() else {
        return Err(ApiError::unauthorized());
    };

    let client_key = extract_client_key(&state.auth, &headers, peer_ip);
    if state.auth.is_rate_limited(&client_key).await {
        return Err(ApiError::too_many_requests());
    }

    let token = req.token.trim();
    if !state.auth.verify_bearer(token) {
        state.auth.record_failure(&client_key).await;
        return Err(ApiError::unauthorized());
    }

    let secure_attr = if should_mark_secure(&state.auth, &headers) {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{SESSION_COOKIE_NAME}={session_hex}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_MAX_AGE_SECS}{secure_attr}"
    );
    let val = HeaderValue::from_str(&cookie)
        .map_err(|e| ApiError::internal(format!("failed to build session cookie header: {e}")))?;

    let mut resp = StatusCode::NO_CONTENT.into_response();
    resp.headers_mut().insert(SET_COOKIE, val);
    Ok(resp)
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/logout",
    responses((status = 204, description = "Session cookie cleared"))
)]
pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let secure_attr = if should_mark_secure(&state.auth, &headers) {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0{secure_attr}"
    );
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
    fn auth_config_verifies_exact_token_including_cookie_special_chars() {
        let cfg = AuthConfig::from_token(Some("foo;bar, baz=1".into()), false);
        assert!(cfg.verify_bearer("foo;bar, baz=1"));
        assert!(!cfg.verify_bearer("foo"));
        let cookie = cfg.session_cookie_hex.as_deref().unwrap();
        assert_eq!(cookie.len(), 64);
        assert!(cookie.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(cfg.verify_session_cookie(cookie));
        assert!(!cfg.verify_session_cookie("foo;bar, baz=1"));
    }
}
