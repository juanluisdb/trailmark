# Trailmark

A personal map and hiking journal with a Rust API, SQLite storage, a MapLibre web app and an Android client.

## Start a disposable journal

Install [mise](https://mise.jdx.dev/getting-started.html) (on macOS, `brew install mise`) and a native build toolchain (on macOS, `xcode-select --install`). Review the repository’s mise configuration before trusting it. From the repository root, run

```sh
mise trust
mise install --locked
mise run setup
mise run dev
```

Open the URL Vite prints. Each launch starts a loopback API on an available port with its own empty SQLite file. Ctrl+C removes the temporary journal. The interactive map and geocoder use live providers. Use synthetic data for development.

Setup uses the committed tool versions, installs web dependencies from the lockfile and enables this clone’s Git hooks. It preserves any custom hooks path. The commit hook checks staged whitespace and formatting without modifying the index. The push hook checks the outgoing branch at HEAD with a clean tracked tree. Changes to Android, Rust or the API contract also run the Android checks. Browser tests are always explicit.

## Verify a change

| Command | Scope |
| --- | --- |
| `mise run check` | Parallel Rust formatting, Clippy, tests, API drift, web formatting, lint, types, unit tests and build |
| `mise exec -- scripts/check.sh test` | One lane. Choose `rust`, `style`, `types`, `test` or `build` |
| `mise run fmt` | Apply rustfmt and Oxfmt |
| `mise run generate` | Refresh both OpenAPI artifacts from Rust |
| `mise run check:android` | JVM tests, Android lint and debug APK |
| `mise run e2e` | Build both apps, install Playwright Chromium and test disposable journals with local provider fixtures |

For Android, install the Android SDK Command-line Tools through Android Studio. Set `ANDROID_HOME` if the SDK is outside the standard location. Run `mise trust android/mise.toml` and `mise run setup:android` to install the pinned JDK, SDK platform 37.2, build tools and platform tools, and build the app. Accept any SDK license prompts yourself.

For browser failures, open the retained trace with `cd web && mise exec -- pnpm exec playwright show-trace <path-to-trace.zip>`. The browser suite uses the built web app, real API and real SQLite. The fixtures intercept map providers and serve local geocoding responses.

## Use a persistent journal

```sh
(cd web && mise exec -- pnpm build)
DB_PATH=./data/hiking.db mise exec -- cargo run --locked --bin hiking
```

The server serves the built app at http://127.0.0.1:8080. For Docker, configure authentication with `API_TOKEN` and/or `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD` (Cloudflare Access RS256 JWT verification, with `COOKIE_SECURE=true` behind HTTPS) and run `docker compose up --build`. Optionally set `GOOGLE_MAPS_API_KEY` (with Maps Tools API + Places API (New) enabled) to auto-resolve Google Maps POI share links that omit coordinates; without it, those links fall back to pre-filled place search. Back up before upgrading the server. SQLite’s online backup works while the journal is open.

```sh
DB_PATH=./data/hiking.db mise exec -- cargo run --locked --bin hiking -- backup ./backups/hiking-backup.db
```

Back up the database before upgrading, and update the server and Android app together when the API contract changes. New drafts use a request UUID so retrying the same save after a connection loss recovers the existing spot. The clients retain the pending request in memory for the active draft. If you close the app or discard the draft, check the journal before starting another save.
