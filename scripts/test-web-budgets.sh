#!/usr/bin/env bash
# Size of the pages in the web image APP_VERSION.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
docker run --rm --network none \
  -v "$PWD/scripts/check-web-budgets.mjs:/check-web-budgets.mjs:ro" \
  -v "$PWD/apps/web/performance-budgets.json:/performance-budgets.json:ro" \
  "botparty-web:${APP_VERSION:-local}" node /check-web-budgets.mjs /app/apps/web/.next /performance-budgets.json
