#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

(cd web && pnpm install --frozen-lockfile)
hooks=$(git config --get core.hooksPath || true)
case "$hooks" in
  ""|.githooks) git config --local core.hooksPath .githooks ;;
  *) echo "Keeping existing core.hooksPath ($hooks). Chain .githooks/pre-commit and .githooks/pre-push there." >&2 ;;
esac
