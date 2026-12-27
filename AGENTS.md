# Developing Trailmark

Use synthetic data only. Keep personal databases, credentials and real journal contents out of fixtures, logs and traces.

- Start with the [README](README.md) for mise and SDK setup. Run `mise run dev` for an isolated, temporary journal. Never point development checks at a personal database.
- Domain rules live in `crates/domain`. SQLite queries, indexes and numbered migrations live in `crates/storage`. Test persistence and pagination against SQLite. Add a migration instead of editing an applied one.
- `crates/server` owns the Axum routes and OpenAPI annotations. Test observable HTTP behavior against the router. Run `mise run generate` and commit both `openapi.json` and `web/src/api/generated.ts`. Never hand-edit either.
- Web reads and writes live in `web/src/api`, components in `web/src/components` and map behavior in `web/src/map`. Reuse a draft’s request UUID after an ambiguous save. A confirmed spot stays saved if an attachment fails.
- Android networking and state live under `android/app/src/main/kotlin/com/trailmark/app/{data,ui}`. Exercise ordering with controlled responses instead of sleeps.
- Reproduce the failure first. Run focused tests during edits, then `mise run check`. Also run `mise run check:android` for Android or shared API changes. Choose `mise run e2e` explicitly when user journeys, map behavior, authentication or client/server integration need browser proof.
- Report the behavior verified, commands, any blocked checks and the failing trace or property seed when relevant. Local hooks run no browser tests. There is no hosted CI gate.
