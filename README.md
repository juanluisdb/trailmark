# Trailmark

Personal spatial bookmark and private hiking journal — one Rust core + SQLite + OpenAPI 3.1 API + MapLibre web map, deploy-agnostic (local or single-container Docker).

## Quick Start (Local)

```bash
# 1. Build web UI
cd web && pnpm install && pnpm build && cd ..

# 2. Start Rust server (serves API + built web UI at http://127.0.0.1:8080)
cargo run --bin hiking
```

For hot-reloading web development, run `cargo run --bin hiking` in one terminal and `cd web && pnpm dev` in another (`http://127.0.0.1:5173`).

## Docker

```bash
# Remote / LAN hosting requires API_TOKEN (or ALLOW_UNAUTHENTICATED=true)
API_TOKEN="your-secret-token" docker compose up --build
```

## Online SQLite Backup

Uses SQLite's native Online Backup API (safe while WAL mode is active):

```bash
DB_PATH=./data/hiking.db cargo run --bin hiking -- backup ./backups/hiking-backup.db
```

## Verification & OpenAPI Codegen

```bash
# Regenerate openapi.json + TypeScript API client after changing Rust routes/types
cargo run --quiet --bin hiking -- --print-openapi > openapi.json
cd web && pnpm gen:api && cd ..

# Run clippy, Rust tests, OpenAPI drift check, TS typecheck, and Vite build
./scripts/check.sh
```
