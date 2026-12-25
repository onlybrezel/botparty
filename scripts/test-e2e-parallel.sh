#!/usr/bin/env bash
# Build the release images once, then run each browser and the auxiliary suites
# in separate Compose projects. Each project has its own database and seeded data.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="${E2E_LOG_DIR:-$(mktemp -d)}"
mkdir -p "${LOG_DIR}"
export APP_VERSION="${APP_VERSION:-e2e-${$}}"
unset E2E_RESULT_DIR

names=()
pids=()

stop_suites() {
  trap - INT TERM
  for pid in "${pids[@]}"; do kill -TERM "${pid}" 2>/dev/null || true; done
  wait || true
  exit 130
}
trap stop_suites INT TERM

start_suite() {
  local name="$1"
  shift
  env E2E_SKIP_BUILD=true "E2E_RESULT_DIR=${LOG_DIR}/${name}" "$@" \
    "${SCRIPT_DIR}/test-e2e-docker.sh" > "${LOG_DIR}/${name}.log" 2>&1 &
  names+=("${name}")
  pids+=("$!")
}

if [[ "${E2E_SKIP_BUILD:-false}" != true ]]; then
  E2E_BUILD_ONLY=true "${SCRIPT_DIR}/test-e2e-docker.sh"
fi
for browser in chromium firefox webkit; do
  # Each half has its own database. The tests of one file stay together and in order.
  for half in 1 2; do
    start_suite "${browser}-${half}" "E2E_PLAYWRIGHT_PROJECT=${browser}" "E2E_SHARD=${half}/2" E2E_SKIP_AUXILIARY=true
  done
done
start_suite auxiliary E2E_SKIP_FUNCTIONAL=true

status=0
for index in "${!pids[@]}"; do
  if wait "${pids[${index}]}"; then
    echo "${names[${index}]}: passed"
  else
    status=1
    echo "${names[${index}]}: failed" >&2
    tail -n 80 "${LOG_DIR}/${names[${index}]}.log" >&2
  fi
done
echo "Logs: ${LOG_DIR}"
exit "${status}"
