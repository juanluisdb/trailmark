use std::net::SocketAddr;
use std::path::PathBuf;

use server::auth::{AuthConfig, validate_bind_security};
use server::{AppState, build_app, build_openapi};
use storage::Storage;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();

    if args.get(1).map(String::as_str) == Some("--print-openapi") {
        let spec = build_openapi();
        println!("{}", serde_json::to_string_pretty(&spec)?);
        return Ok(());
    }

    let db_path = std::env::var("DB_PATH").unwrap_or_else(|_| "./data/hiking.db".into());

    if args.get(1).map(String::as_str) == Some("backup") {
        let dest = args
            .get(2)
            .ok_or("usage: hiking backup <destination-path>")?;
        let storage = Storage::open_file(&db_path)?;
        storage.backup_to(PathBuf::from(dest)).await?;
        println!("backed up {db_path} to {dest}");
        return Ok(());
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "server=info,tower_http=info".into()),
        )
        .init();

    let bind: SocketAddr = std::env::var("BIND")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse()?;
    let api_token = std::env::var("API_TOKEN").ok();
    let cookie_secure = std::env::var("COOKIE_SECURE")
        .ok()
        .is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1");
    let allow_unauthenticated = std::env::var("ALLOW_UNAUTHENTICATED")
        .ok()
        .is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1");

    let auth = AuthConfig::from_token(api_token, cookie_secure);
    validate_bind_security(bind, auth.is_enabled(), allow_unauthenticated)?;

    let photon_url = std::env::var("PHOTON_URL").ok();
    let cors_origin = std::env::var("CORS_ORIGIN").ok();
    let web_dir = std::env::var("WEB_DIR")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            let candidate = PathBuf::from("./web/dist");
            candidate.is_dir().then_some(candidate)
        });

    let storage = Storage::open_file(&db_path)?;
    let state = AppState::new(storage, auth, photon_url);
    let app = build_app(state, web_dir, cors_origin);

    tracing::info!(
        %bind,
        %db_path,
        auth_enabled = app_auth_enabled_log(&bind),
        "starting trailmark server"
    );
    let listener = tokio::net::TcpListener::bind(bind).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

fn app_auth_enabled_log(bind: &SocketAddr) -> &'static str {
    if std::env::var("API_TOKEN")
        .ok()
        .is_some_and(|t| !t.trim().is_empty())
    {
        "enabled"
    } else if bind.ip().is_loopback() {
        "loopback-open"
    } else {
        "explicitly-unauthenticated"
    }
}
