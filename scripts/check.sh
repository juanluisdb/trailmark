#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> Rust clippy"
cargo clippy --workspace --all-targets -- -D warnings

echo "==> Rust tests"
cargo test --workspace

if [[ -f "$ROOT/openapi.json" ]]; then
  echo "==> Checking OpenAPI spec drift"
  TMP_SPEC="$(mktemp)"
  TMP_GEN="$(mktemp)"
  trap 'rm -f "$TMP_SPEC" "$TMP_GEN"' EXIT
  cargo run --quiet --bin hiking -- --print-openapi > "$TMP_SPEC"
  diff -u "$ROOT/openapi.json" "$TMP_SPEC"

  echo "==> Checking generated TypeScript API drift"
  "$ROOT/web/node_modules/.bin/openapi-typescript" "$ROOT/openapi.json" -o "$TMP_GEN"
  diff -u "$ROOT/web/src/api/generated.ts" "$TMP_GEN"
fi

echo "==> Web typecheck, tests, and build"
cd "$ROOT/web"
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run
./node_modules/.bin/vite build
