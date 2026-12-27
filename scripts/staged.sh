#!/usr/bin/env bash
set -euo pipefail
# Format-check the actual index, including partial commits. Never re-stage files.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git diff --cached --name-only --diff-filter=ACMR -z -- '*.rs' web/ |
  git checkout-index --stdin -z --prefix="$tmp/"
while IFS= read -r -d '' file; do
  rustfmt --edition 2024 --check < "$file" || { echo "Run mise run fmt for ${file#"$tmp/"}" >&2; exit 1; }
done < <(find "$tmp" -name '*.rs' -type f -print0)
if [[ -d "$tmp/web" ]]; then
  [[ -f "$tmp/web/.oxfmtrc.json" ]] || cp web/.oxfmtrc.json "$tmp/web/.oxfmtrc.json"
  "$PWD/web/node_modules/.bin/oxfmt" --check "$tmp/web"
fi
