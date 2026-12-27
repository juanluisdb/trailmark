#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cargo run --locked --quiet --bin hiking -- --print-openapi > "$tmp/openapi.json"
web/node_modules/.bin/openapi-typescript "$tmp/openapi.json" -o "$tmp/generated.ts"

case "${1:-check}" in
  generate)
    cp "$tmp/openapi.json" openapi.json
    cp "$tmp/generated.ts" web/src/api/generated.ts
    ;;
  check)
    if ! diff -u openapi.json "$tmp/openapi.json" || ! diff -u web/src/api/generated.ts "$tmp/generated.ts"; then
      echo "Missing or stale API files. Run mise run generate." >&2
      exit 1
    fi
    ;;
  *) echo "Usage: scripts/api.sh [check|generate]" >&2; exit 2 ;;
esac
