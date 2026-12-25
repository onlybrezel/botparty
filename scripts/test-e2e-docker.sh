#!/usr/bin/env bash
# Browser tests against the production images in Docker.
# E2E_TEST_FILE or E2E_PLAYWRIGHT_PROJECT run only a part of them.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="botparty-e2e-${$}"
SECRET_DIR="$(mktemp -d)"
RESULT_DIR="${E2E_RESULT_DIR:-$(mktemp -d)}"
# Match @playwright/test in apps/web/package.json.
RUNNER_IMAGE="mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199"
RESULT_DIR_IS_TEMP=true
if [[ -n "${E2E_RESULT_DIR:-}" ]]; then
  RESULT_DIR_IS_TEMP=false
  if [[ -d "${RESULT_DIR}" ]] && ! chmod -R u+rwX "${RESULT_DIR}" 2>/dev/null; then
    docker run --rm \
      --mount "type=bind,src=${RESULT_DIR},dst=/results" \
      "${RUNNER_IMAGE}" chmod -R a+rwX /results
  fi
  rm -rf "${RESULT_DIR}"
  mkdir -p "${RESULT_DIR}"
fi
COMPOSE=(
  docker compose --env-file /dev/null -p "${PROJECT}"
  -f "${ROOT_DIR}/docker-compose.yml"
  -f "${ROOT_DIR}/docker-compose.e2e.yml"
)

# shellcheck source=scripts/test-secrets.sh
. "${ROOT_DIR}/scripts/test-secrets.sh"
export BOTPARTY_SECRET_DIR="${SECRET_DIR}/secrets"
# nginx allows only a few sign-ins per address. All test browsers share one,
# so they use a copy with higher limits.
export E2E_NGINX_COMMON="${SECRET_DIR}/nginx-common"
cp -r "${ROOT_DIR}/docker/nginx/common" "${E2E_NGINX_COMMON}"
chmod 755 "${SECRET_DIR}" "${E2E_NGINX_COMMON}"
sed -i -e 's/rate=3r\/m/rate=100r\/s/' -e 's/rate=5r\/m/rate=100r\/s/' "${E2E_NGINX_COMMON}/http.conf"
export APP_URL="http://nginx"
export NEXT_PUBLIC_API_URL="http://nginx"
export NEXT_PUBLIC_WS_URL="ws://nginx"
export LIVEKIT_PUBLIC_URL="ws://nginx"
export ADMIN_EMAIL="admin@botparty.test"
export SEED_DEMO_DATA="true"
export SEED_E2E_FIXTURES="true"
export APP_VERSION="${APP_VERSION:-e2e-${$}}"
export PUBLIC_DEPLOYMENT="false"
export LEGAL_NAME="BotParty E2E"
export LEGAL_EMAIL="e2e@botparty.test"
export LEGAL_ADDRESS="Isolated Docker test environment"

cleanup() {
  local exit_code=$?
  if (( exit_code != 0 )); then
    echo "E2E environment failed; recent container logs follow." >&2
    "${COMPOSE[@]}" ps >&2 || echo "Warning: failed to inspect ${PROJECT}." >&2
    "${COMPOSE[@]}" logs --no-color --tail 200 >&2 || echo "Warning: failed to read ${PROJECT} logs." >&2
  fi
  if ! "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1; then
    echo "Warning: failed to remove ${PROJECT} after E2E." >&2
  fi
  if [[ -d "${RESULT_DIR}" ]] && ! chmod -R u+rwX "${RESULT_DIR}" 2>/dev/null; then
    if ! docker run --rm \
      --mount "type=bind,src=${RESULT_DIR},dst=/results" \
      "${RUNNER_IMAGE}" chmod -R a+rwX /results >/dev/null 2>&1; then
      echo "Warning: failed to restore test result permissions in ${RESULT_DIR}." >&2
    fi
  fi
  rm -rf "${SECRET_DIR}"
  if [[ "${RESULT_DIR_IS_TEMP}" == true ]]; then
    rm -rf "${RESULT_DIR}"
  fi
  return "${exit_code}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir "${SECRET_DIR}/secrets"
SECRET_DIR="${SECRET_DIR}/secrets" write_test_secrets

if [[ "${1:-}" == --budgets ]]; then
  "${COMPOSE[@]}" run --rm --build --no-deps web-budgets
  exit 0
fi

"${COMPOSE[@]}" config --quiet
if [[ "${E2E_SKIP_BUILD:-false}" != true ]]; then
  "${COMPOSE[@]}" build api web arena
fi
if [[ "${E2E_BUILD_ONLY:-false}" == true ]]; then
  exit 0
fi
"${COMPOSE[@]}" up -d nginx
for _ in $(seq 1 60); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "${PROJECT}-nginx-1")" == healthy ]] && break
  sleep 1
done

if [[ "${1:-}" == --client ]]; then
  # Shares the network of the video server, so video needs no public address.
  docker run --rm --init \
    --name "${PROJECT}-client" \
    --network "container:${PROJECT}-livekit-1" \
    --security-opt no-new-privileges:true \
    --mount "type=bind,src=${CLIENT_DIR},dst=/client,readonly" \
    --mount "type=bind,src=${ROOT_DIR}/scripts/client-server-test.py,dst=/test.py,readonly" \
    -e USER_PASSWORD='E2eDemoPassword!2026' \
    "${CLIENT_IMAGE}" python /test.py
  exit 0
fi

set +e
docker run --rm --init --ipc=host \
  --name "${PROJECT}-e2e-runner" \
  --network "${PROJECT}_frontend" \
  --security-opt no-new-privileges:true \
  --pids-limit 512 \
  --memory 2g \
  --cpus 2 \
  --mount "type=bind,src=${ROOT_DIR},dst=/work,readonly" \
  --mount "type=bind,src=${ROOT_DIR}/apps/web/tests/e2e/visual,dst=/work/apps/web/tests/e2e/visual" \
  --mount "type=bind,src=${RESULT_DIR},dst=/results" \
  -e CI=true \
  -e PLAYWRIGHT_EXTERNAL_SERVERS=true \
  -e PLAYWRIGHT_BASE_URL=http://nginx \
  -e PLAYWRIGHT_OUTPUT_DIR=/results \
  -e API_URL=http://api:4000 \
  -e E2E_ADMIN_EMAIL=admin@botparty.test \
  -e E2E_ADMIN_PASSWORD='E2eAdminPassword!2026' \
  -e E2E_USER_PASSWORD='E2eDemoPassword!2026' \
  -e E2E_TEST_FILE="${E2E_TEST_FILE:-}" \
  -e E2E_PLAYWRIGHT_PROJECT="${E2E_PLAYWRIGHT_PROJECT:-}" \
  -e E2E_SHARD="${E2E_SHARD:-}" \
  -e E2E_SKIP_FUNCTIONAL="${E2E_SKIP_FUNCTIONAL:-false}" \
  -e E2E_SKIP_AUXILIARY="${E2E_SKIP_AUXILIARY:-false}" \
  -e E2E_UPDATE_VISUAL_SNAPSHOTS="${E2E_UPDATE_VISUAL_SNAPSHOTS:-false}" \
  "${RUNNER_IMAGE}" \
  bash -lc 'cd /work/apps/web; code=0; playwright=/work/apps/web/node_modules/.bin/playwright; functional_args=(); if [[ -n "$E2E_TEST_FILE" ]]; then functional_args+=("$E2E_TEST_FILE"); fi; if [[ -n "$E2E_PLAYWRIGHT_PROJECT" ]]; then functional_args+=("--project=$E2E_PLAYWRIGHT_PROJECT"); fi; if [[ -n "$E2E_SHARD" ]]; then functional_args+=("--shard=$E2E_SHARD"); fi; if [[ "$E2E_SKIP_FUNCTIONAL" != true ]]; then PLAYWRIGHT_OUTPUT_DIR=/results/functional "$playwright" test "${functional_args[@]}" || code=$?; fi; if (( code == 0 )) && [[ "$E2E_SKIP_AUXILIARY" != true ]]; then PLAYWRIGHT_OUTPUT_DIR=/results/responsive "$playwright" test --config playwright.responsive.config.ts || code=$?; fi; if (( code == 0 )) && [[ "$E2E_SKIP_AUXILIARY" != true ]]; then visual_args=(); if [[ "$E2E_UPDATE_VISUAL_SNAPSHOTS" == true ]]; then visual_args+=(--update-snapshots=all); fi; PLAYWRIGHT_OUTPUT_DIR=/results/visual "$playwright" test --config playwright.visual.config.ts "${visual_args[@]}" || code=$?; fi; chmod -R a+rwX /results; exit $code'
RUNNER_STATUS=$?
set -e

if (( RUNNER_STATUS != 0 )); then
  exit "${RUNNER_STATUS}"
fi

echo 'Docker E2E suite passed.'
