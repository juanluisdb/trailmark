use std::net::SocketAddr;
use std::path::PathBuf;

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
    let web_dir = std::env::var("WEB_DIR")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            let candidate = PathBuf::from("./web/dist");
            candidate.is_dir().then_some(candidate)
        });

    let storage = Storage::open_file(&db_path)?;
    let app = build_app(AppState { storage }, web_dir);

    tracing::info!(%bind, %db_path, "starting trailmark server");
    let listener = tokio::net::TcpListener::bind(bind).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
