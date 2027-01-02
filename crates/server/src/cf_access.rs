use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};
use url::Url;

const JWKS_TTL: Duration = Duration::from_secs(60 * 60);
const REFRESH_COOLDOWN: Duration = Duration::from_secs(60);
const JWKS_FETCH_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_JWKS_KEYS: usize = 32;

#[derive(Clone, Debug)]
pub struct CloudflareAccessConfig {
    team_domain: String,
    audience: String,
    issuer: String,
    jwks_url: String,
}

impl CloudflareAccessConfig {
    pub fn parse(
        team_domain: Option<String>,
        audience: Option<String>,
    ) -> Result<Option<Self>, String> {
        let domain = team_domain
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let aud = audience
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        match (domain, aud) {
            (None, None) => Ok(None),
            (Some(_), None) | (None, Some(_)) => {
                Err("CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD must both be set together".into())
            }
            (Some(raw_domain), Some(audience)) => {
                let normalized = normalize_team_domain(&raw_domain)?;
                let issuer = format!("https://{normalized}");
                let jwks_url = format!("{issuer}/cdn-cgi/access/certs");
                Ok(Some(Self {
                    team_domain: normalized,
                    audience,
                    issuer,
                    jwks_url,
                }))
            }
        }
    }

    pub fn team_domain(&self) -> &str {
        &self.team_domain
    }

    #[cfg(test)]
    pub(crate) fn with_jwks_url(mut self, jwks_url: String) -> Self {
        self.jwks_url = jwks_url;
        self
    }
}

fn normalize_team_domain(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let parsed =
        Url::parse(&with_scheme).map_err(|_| format!("invalid CF_ACCESS_TEAM_DOMAIN '{raw}'"))?;
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || (parsed.path() != "/" && !parsed.path().is_empty())
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(format!(
            "CF_ACCESS_TEAM_DOMAIN '{raw}' must be a bare HTTPS hostname (e.g. myteam.cloudflareaccess.com)"
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| format!("CF_ACCESS_TEAM_DOMAIN '{raw}' is missing host"))?
        .to_ascii_lowercase();
    if !host.contains('.') {
        return Err(format!(
            "CF_ACCESS_TEAM_DOMAIN '{raw}' must be a full domain (e.g. myteam.cloudflareaccess.com)"
        ));
    }
    Ok(host)
}

#[derive(Default)]
struct JwksCache {
    keys: HashMap<String, DecodingKey>,
    fetched_at: Option<Instant>,
    last_attempt_at: Option<Instant>,
}

impl JwksCache {
    fn is_fresh(&self) -> bool {
        self.fetched_at
            .is_some_and(|at| at.elapsed() < JWKS_TTL && !self.keys.is_empty())
    }

    fn can_refresh(&self, cooldown: Duration) -> bool {
        self.last_attempt_at
            .is_none_or(|at| at.elapsed() >= cooldown)
    }
}

#[derive(Clone)]
pub struct CloudflareAccessVerifier {
    config: CloudflareAccessConfig,
    http: reqwest::Client,
    cache: Arc<RwLock<JwksCache>>,
    refresh_lock: Arc<Mutex<()>>,
    refresh_cooldown: Duration,
}

impl CloudflareAccessVerifier {
    pub fn new(config: CloudflareAccessConfig) -> Self {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(JWKS_FETCH_TIMEOUT)
            .build()
            .expect("build Cloudflare Access JWKS reqwest client");
        Self {
            config,
            http,
            cache: Arc::new(RwLock::new(JwksCache::default())),
            refresh_lock: Arc::new(Mutex::new(())),
            refresh_cooldown: REFRESH_COOLDOWN,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_refresh_cooldown(mut self, cooldown: Duration) -> Self {
        self.refresh_cooldown = cooldown;
        self
    }

    pub async fn verify_jwt(&self, token: &str) -> bool {
        let header = match decode_header(token) {
            Ok(h) => h,
            Err(err) => {
                tracing::warn!(reason = ?err.kind(), "rejected Cloudflare Access JWT header");
                return false;
            }
        };
        if header.alg != Algorithm::RS256 {
            tracing::warn!(alg = ?header.alg, "rejected Cloudflare Access JWT with non-RS256 algorithm");
            return false;
        }
        let Some(kid) = header.kid.as_deref().filter(|k| !k.is_empty()) else {
            tracing::warn!("rejected Cloudflare Access JWT missing kid");
            return false;
        };

        let Some(decoding_key) = self.resolve_key(kid).await else {
            tracing::warn!("rejected Cloudflare Access JWT with unknown signing key");
            return false;
        };

        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_audience(&[self.config.audience.as_str()]);
        validation.set_issuer(&[self.config.issuer.as_str()]);
        validation.leeway = 60;
        validation.validate_exp = true;
        validation.validate_nbf = true;
        validation.set_required_spec_claims(&["exp", "aud", "iss"]);

        #[derive(Deserialize)]
        struct AccessClaims {}

        match decode::<AccessClaims>(token, &decoding_key, &validation) {
            Ok(_) => true,
            Err(err) => {
                tracing::warn!(reason = ?err.kind(), "rejected Cloudflare Access JWT claims or signature");
                false
            }
        }
    }

    async fn resolve_key(&self, kid: &str) -> Option<DecodingKey> {
        {
            let cache = self.cache.read().await;
            if cache.is_fresh()
                && let Some(key) = cache.keys.get(kid)
            {
                return Some(key.clone());
            }
        }

        let _guard = self.refresh_lock.lock().await;
        {
            let cache = self.cache.read().await;
            if cache.is_fresh()
                && let Some(key) = cache.keys.get(kid)
            {
                return Some(key.clone());
            }
            if !cache.can_refresh(self.refresh_cooldown) {
                return cache.keys.get(kid).cloned();
            }
        }

        self.refresh_jwks().await;

        let cache = self.cache.read().await;
        cache.keys.get(kid).cloned()
    }

    async fn refresh_jwks(&self) {
        let attempt_time = Instant::now();
        {
            let mut cache = self.cache.write().await;
            cache.last_attempt_at = Some(attempt_time);
        }

        let resp = match self.http.get(&self.config.jwks_url).send().await {
            Ok(resp) => resp,
            Err(err) => {
                tracing::warn!(
                    timeout = err.is_timeout(),
                    connect = err.is_connect(),
                    "failed to fetch Cloudflare Access JWKS"
                );
                return;
            }
        };

        if !resp.status().is_success() {
            tracing::warn!(
                status = resp.status().as_u16(),
                "Cloudflare Access JWKS endpoint returned non-success status"
            );
            return;
        }

        let jwks: JwkSet = match resp.json().await {
            Ok(parsed) => parsed,
            Err(_) => {
                tracing::warn!("Cloudflare Access JWKS endpoint returned invalid JSON");
                return;
            }
        };

        let mut next_keys = HashMap::new();
        for jwk in jwks.keys.into_iter().take(MAX_JWKS_KEYS) {
            let Some(kid) = jwk.common.key_id.clone().filter(|k| !k.is_empty()) else {
                continue;
            };
            if let Ok(key) = DecodingKey::from_jwk(&jwk) {
                next_keys.insert(kid, key);
            }
        }

        if next_keys.is_empty() {
            tracing::warn!("Cloudflare Access JWKS response contained no usable signing keys");
            return;
        }

        let mut cache = self.cache.write().await;
        cache.keys = next_keys;
        cache.fetched_at = Some(Instant::now());
    }
}

#[cfg(test)]
mod tests {
    use super::CloudflareAccessConfig;

    #[test]
    fn config_parse_validates_and_normalizes_team_domain() {
        assert!(CloudflareAccessConfig::parse(None, None).unwrap().is_none());
        assert!(
            CloudflareAccessConfig::parse(Some("team.cloudflareaccess.com".into()), None).is_err()
        );
        assert!(CloudflareAccessConfig::parse(None, Some("aud-123".into())).is_err());

        let cfg = CloudflareAccessConfig::parse(
            Some("https://MyTeam.CloudflareAccess.com/".into()),
            Some("aud-tag-123".into()),
        )
        .unwrap()
        .unwrap();
        assert_eq!(cfg.team_domain(), "myteam.cloudflareaccess.com");
        assert_eq!(
            cfg.jwks_url,
            "https://myteam.cloudflareaccess.com/cdn-cgi/access/certs"
        );

        assert!(
            CloudflareAccessConfig::parse(
                Some("http://team.cloudflareaccess.com".into()),
                Some("aud".into())
            )
            .is_err()
        );
        assert!(
            CloudflareAccessConfig::parse(
                Some("team.cloudflareaccess.com/extra".into()),
                Some("aud".into())
            )
            .is_err()
        );
    }
}
