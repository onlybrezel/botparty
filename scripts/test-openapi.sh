#!/usr/bin/env bash
# docs/openapi.json has to match the controllers. Needs a built API.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
current="$(mktemp)"
trap 'rm -f "$current"' EXIT
node apps/api/dist/openapi/export-openapi.js "$current"
diff -u docs/openapi.json "$current" || {
  echo 'docs/openapi.json is out of date. Run: pnpm openapi:export' >&2
  exit 1
}
