#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

rust() {
  cargo fmt --all -- --check
  cargo clippy --locked --workspace --all-targets -- -D warnings
  cargo clippy --locked --workspace --lib --bins -- -D clippy::unwrap_used -D clippy::dbg_macro -D clippy::todo -D unsafe_code
  cargo test --locked --workspace --quiet
  scripts/api.sh check
}

web() {
  cd web
  export PATH="$PWD/node_modules/.bin:$PATH"
  case "$1" in
    style) oxfmt --check . && oxlint src tests tools *.config.ts ;;
    types) tsc --noEmit ;;
    test) vitest run src ;;
    build) vite build ;;
  esac
}

lanes=(rust style types test build)
lane() {
  case "$1" in
    rust) rust ;;
    style|types|test|build) web "$1" ;;
    *) echo "Expected one of: ${lanes[*]}" >&2; exit 2 ;;
  esac
}

if [[ $# -gt 0 ]]; then
  lane "$1"
  exit
fi
if [[ ! -x web/node_modules/.bin/oxlint ]]; then
  echo "Missing web dependencies. Run mise run setup." >&2
  exit 1
fi

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
pids=()
for name in "${lanes[@]}"; do
  (
    if scripts/check.sh "$name" >"$logs/$name" 2>&1; then
      echo "✓ $name"
    else
      cat "$logs/$name" >&2
      echo "Failed: mise exec -- scripts/check.sh $name" >&2
      exit 1
    fi
  ) &
  pids+=("$!")
done

status=0
for pid in "${pids[@]}"; do
  wait "$pid" || status=1
done
exit "$status"
