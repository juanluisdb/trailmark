use std::net::SocketAddr;
use std::path::PathBuf;

use server::auth::{AuthConfig, validate_bind_security};
use server::cf_access::{CloudflareAccessConfig, CloudflareAccessVerifier};
use server::resolve_url::GoogleMapsResolver;
use server::{AppState, build_app, build_openapi, parse_cors_origin};
use storage::Storage;

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();

    if args.get(1).map(String::as_str) == Some("--print-openapi") {
        let spec = build_openapi();
        println!("{}", serde_json::to_string_pretty(&spec)?);
        return Ok(());
    }

    let db_path = non_empty_env("DB_PATH").unwrap_or_else(|| "./data/hiking.db".into());

    if args.get(1).map(String::as_str) == Some("backup") {
        let dest = args
            .get(2)
            .ok_or("usage: hiking backup <destination-path>")?;
        Storage::backup_file_read_only(&db_path, dest)?;
        println!("backed up {db_path} to {dest}");
        return Ok(());
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "server=info,tower_http=info".into()),
        )
        .init();

    let bind: SocketAddr = non_empty_env("BIND")
        .unwrap_or_else(|| "127.0.0.1:8080".into())
        .parse()?;
    let api_token = non_empty_env("API_TOKEN");
    let cf_access = CloudflareAccessConfig::parse(
        non_empty_env("CF_ACCESS_TEAM_DOMAIN"),
        non_empty_env("CF_ACCESS_AUD"),
    )?
    .map(CloudflareAccessVerifier::new);
    let cookie_secure =
        non_empty_env("COOKIE_SECURE").is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1");
    let allow_unauthenticated = non_empty_env("ALLOW_UNAUTHENTICATED")
        .is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1");

    let auth = AuthConfig::from_token(api_token, cookie_secure).with_cf_access(cf_access);
    let auth_enabled = auth.is_enabled();
    let token_auth_enabled = auth.has_token_auth();
    let cf_access_enabled = auth.has_cf_access();
    validate_bind_security(bind, auth_enabled, allow_unauthenticated)?;

    let cors_origin = parse_cors_origin(non_empty_env("CORS_ORIGIN"))?;
    let photon_url = non_empty_env("PHOTON_URL");
    let google_maps_resolver = non_empty_env("GOOGLE_MAPS_API_KEY").map(GoogleMapsResolver::new);
    let google_maps_enabled = google_maps_resolver.is_some();
    let web_dir = non_empty_env("WEB_DIR").map(PathBuf::from).or_else(|| {
        let candidate = PathBuf::from("./web/dist");
        candidate.is_dir().then_some(candidate)
    });

    let storage = Storage::open_file(&db_path)?;
    let state = AppState::new(storage, auth, photon_url).with_google_maps(google_maps_resolver);
    let app = build_app(state, web_dir, cors_origin);

    let auth_mode = if cf_access_enabled && token_auth_enabled {
        "cloudflare-access+token"
    } else if cf_access_enabled {
        "cloudflare-access"
    } else if token_auth_enabled {
        "token"
    } else if bind.ip().is_loopback() {
        "loopback-open"
    } else {
        "explicitly-unauthenticated"
    };
    let listener = tokio::net::TcpListener::bind(bind).await?;
    let address = listener.local_addr()?;
    if bind.port() == 0 {
        // Report the selected port to launchers only after a successful bind.
        println!("http://{address}");
    }
    tracing::info!(
        %address,
        %db_path,
        auth_mode,
        google_maps_resolver = google_maps_enabled,
        "starting trailmark server"
    );
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received, draining connections");
}
