#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
PROJECT="botparty-dev-smoke-$$"
SECRET_DIR="$(mktemp -d)"
SOURCE_DIR="$(mktemp -d)"
COMPOSE=(
  docker compose --env-file /dev/null -p "${PROJECT}"
  -f docker-compose.yml
  -f docker-compose.dev.yml
  -f docker-compose.smoke.yml
)

export BOTPARTY_SECRET_DIR="${SECRET_DIR}"
export POSTGRES_HOST_PORT=0
export REDIS_HOST_PORT=0
export API_HOST_PORT=0
export WEB_HOST_PORT=0
export API_SOURCE_DIR="${SOURCE_DIR}/api"
export WEB_SOURCE_DIR="${SOURCE_DIR}/web"

cleanup() {
  local code=$?
  trap '' INT TERM
  ((code == 0)) || "${COMPOSE[@]}" logs --no-color --timestamps --tail 60 api web >&2 || true
  if ! "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1; then
    echo "Warning: failed to remove ${PROJECT} after the smoke test." >&2
  fi
  rm -rf "${SECRET_DIR}" "${SOURCE_DIR}"
}
trap cleanup EXIT

mkdir -p "${API_SOURCE_DIR}" "${WEB_SOURCE_DIR}"
cp -a apps/api/src/. "${API_SOURCE_DIR}/"
cp -a apps/web/src/. "${WEB_SOURCE_DIR}/"

# shellcheck source=scripts/test-secrets.sh
. scripts/test-secrets.sh
write_test_secrets

wait_for_health() {
  local service="$1"
  local container="${PROJECT}-${service}-1"
  local state
  for _ in $(seq 1 120); do
    if ! state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container}" 2>/dev/null)"; then
      state="missing"
    fi
    if [[ "${state}" == healthy ]]; then
      return 0
    fi
    if [[ "${state}" == exited || "${state}" == dead ]]; then
      break
    fi
    sleep 1
  done
  "${COMPOSE[@]}" ps
  "${COMPOSE[@]}" logs --no-color "${service}"
  return 1
}

wait_for_reload() {
  local service="$1"
  local source_file="$2"
  local log_pattern="$3"
  local probe_url="${4:-}"
  local container="${PROJECT}-${service}-1"
  local first_new_line
  first_new_line="$(( $(docker logs "${container}" 2>&1 | wc -l) + 1 ))"

  # The smoke uses isolated source copies, so a real content change is safe and
  # verifies the watcher behavior more accurately than an mtime-only touch.
  printf '\n' >> "${source_file}"
  for _ in $(seq 1 30); do
    if [[ -n "${probe_url}" ]]; then
      if ! curl --fail --silent "${probe_url}" >/dev/null 2>&1; then
        : # The watcher may be restarting while the probe is used to trigger compilation.
      fi
    fi
    if docker logs "${container}" 2>&1 \
      | tail -n "+${first_new_line}" \
      | grep -E "${log_pattern}" >/dev/null; then
      return 0
    fi
    sleep 1
  done

  docker logs "${container}" 2>&1 | tail -n "+${first_new_line}"
  echo "${service} did not reload after its mounted source changed." >&2
  return 1
}

wait_for_rendered_reload() {
  local source_file="$1"
  local probe_url="$2"
  local marker="${PROJECT}-rendered-update"
  local response
  node --input-type=module - "${source_file}" "${marker}" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
const [sourceFile, marker] = process.argv.slice(2);
const source = readFileSync(sourceFile, 'utf8');
// The last section is always shown, the ones before it need robots.
const position = source.lastIndexOf('<section ');
if (position < 0) throw new Error('Home page smoke fixture needs a section element');
writeFileSync(
  sourceFile,
  `${source.slice(0, position)}<section data-dev-smoke="${marker}" ${source.slice(position + 9)}`,
);
NODE
  for _ in $(seq 1 30); do
    if response="$(curl --fail --silent "${probe_url}")" && [[ "$response" == *"$marker"* ]]; then return 0; fi
    sleep 1
  done
  echo 'Web did not serve the updated mounted source.' >&2
  return 1
}

"${COMPOSE[@]}" config --quiet
if [[ "${DEV_COMPOSE_SKIP_BUILD:-false}" != true ]]; then
  "${COMPOSE[@]}" build api web
fi

"${COMPOSE[@]}" up -d postgres redis seaweedfs livekit-config livekit
wait_for_health postgres
wait_for_health redis
wait_for_health seaweedfs
"${COMPOSE[@]}" run --rm object-storage-init
wait_for_health livekit

"${COMPOSE[@]}" run --rm migrate

"${COMPOSE[@]}" up -d --no-deps api
wait_for_health api
"${COMPOSE[@]}" up -d --no-deps web
wait_for_health web

api_port="$("${COMPOSE[@]}" port api 4000 | awk -F: 'END { print $NF }')"
web_port="$("${COMPOSE[@]}" port web 3000 | awk -F: 'END { print $NF }')"
curl --fail --silent --show-error --retry 10 --retry-delay 1 --retry-all-errors "http://127.0.0.1:${api_port}/api/v1/health/live" >/dev/null
curl --fail --silent --show-error --retry 10 --retry-delay 1 --retry-all-errors "http://127.0.0.1:${web_port}/" >/dev/null

api_mounts="$(docker inspect -f '{{range .Mounts}}{{println .Destination}}{{end}}' "${PROJECT}-api-1")"
web_mounts="$(docker inspect -f '{{range .Mounts}}{{println .Destination}}{{end}}' "${PROJECT}-web-1")"
grep -qx '/app/apps/api/src' <<<"${api_mounts}"
grep -qx '/app/apps/web/src' <<<"${web_mounts}"
grep -q '"dev"' <<<"$(docker inspect -f '{{json .Config.Cmd}}' "${PROJECT}-api-1")"
grep -q '"dev"' <<<"$(docker inspect -f '{{json .Config.Cmd}}' "${PROJECT}-web-1")"

wait_for_reload api "${API_SOURCE_DIR}/main.ts" 'File change detected|Starting incremental compilation'
wait_for_health api
wait_for_rendered_reload "${WEB_SOURCE_DIR}/app/page.tsx" "http://127.0.0.1:${web_port}/"
wait_for_health web

echo 'Development Compose runtime smoke passed.'
