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
  trap 'rm -f "$TMP_SPEC"' EXIT
  cargo run --quiet --bin hiking -- --print-openapi > "$TMP_SPEC"
  diff -u "$ROOT/openapi.json" "$TMP_SPEC"
fi

echo "==> Web typecheck, tests, and build"
cd "$ROOT/web"
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run --passWithNoTests
./node_modules/.bin/vite build
