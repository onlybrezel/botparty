#!/usr/bin/env bash
# ./check.sh         lint, types, unit tests and scripts (about a minute)
# ./check.sh --full  also migrations, production images, browser tests,
#                    installation, backup and restore
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
FULL=false
case "${1:-}" in
  '') ;;
  --full) FULL=true ;;
  *) echo 'Usage: ./check.sh [--full]' >&2; exit 64 ;;
esac

LOGS="$(mktemp -d "${TMPDIR:-/tmp}/botparty-check-XXXXXX")"
FAILED=()
SKIPPED=()
names=()
pids=()

# in_background NAME COMMAND...: runs the command next to the others.
in_background() {
  local name="$1"
  shift
  (
    set -e
    SECONDS=0
    "$@"
    echo "$SECONDS" > "$LOGS/$name.seconds"
  ) > "$LOGS/$name.log" 2>&1 &
  names+=("$name")
  pids+=("$!")
}

wait_for_all() {
  local index name
  for index in "${!pids[@]}"; do
    name="${names[$index]}"
    if ! wait "${pids[$index]}"; then
      printf '  FAILED  %-12s %s\n' "$name" "$LOGS/$name.log"
      tail -n 40 "$LOGS/$name.log"
      FAILED+=("$name")
    elif grep -s '^Skipped: ' "$LOGS/$name.log" >/dev/null; then
      printf '  SKIPPED %-12s %s\n' "$name" "$(sed -n 's/^Skipped: //p' "$LOGS/$name.log")"
      SKIPPED+=("$name")
    else
      printf '  ok      %-12s %ss\n' "$name" "$(<"$LOGS/$name.seconds")"
    fi
  done
  names=()
  pids=()
}

finish() {
  if ((${#FAILED[@]})); then
    printf '\nFailed: %s\nLogs: %s\n' "${FAILED[*]}" "$LOGS"
    exit 1
  fi
  rm -rf "$LOGS"
  if ((${#SKIPPED[@]})); then
    printf '\nAll other checks passed. Skipped: %s\n' "${SKIPPED[*]}"
  else
    printf '\nAll checks passed.\n'
  fi
  exit 0
}

# shellcheck disable=SC2317,SC2329 # called by the trap
stop_all() {
  trap - INT TERM
  for pid in "${pids[@]}"; do pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null; done
  wait
  exit 130
}
trap stop_all INT TERM

# ─── Steps ──────────────────────────────────────────────────────

prepare() {
  pnpm install --frozen-lockfile --prefer-offline
  pnpm --filter @botparty/prisma db:generate
  pnpm --filter @botparty/shared build
}

check_code() {
  pnpm exec turbo run lint typecheck --continue --output-logs=errors-only
}

check_scripts() {
  node --test scripts/*.test.mjs
  node scripts/check-env-parity.mjs
  if command -v shellcheck >/dev/null; then
    shellcheck -x -S warning ./*.sh scripts/*.sh docker/*/*.sh
  else
    for file in ./*.sh scripts/*.sh; do bash -n "$file"; done
  fi
  ./scripts/test-setup.sh
}

check_compose() {
  local compose=(docker compose --env-file /dev/null -f docker-compose.yml) rendered
  "${compose[@]}" config --quiet
  "${compose[@]}" --profile '*' config --quiet
  "${compose[@]}" -f docker-compose.dev.yml config --quiet
  "${compose[@]}" -f docker-compose.e2e.yml config --quiet
  # Passwords and keys belong in files, never in the container settings.
  rendered="$("${compose[@]}" --profile '*' config)"
  if grep -E '^ +(POSTGRES_PASSWORD|[A-Z0-9_]*(SECRET|SECRET_ACCESS_KEY|ENCRYPTION_KEY)):' <<<"$rendered"; then
    echo 'These settings contain a secret.' >&2
    return 1
  fi
  if grep -E '^ +cpus:|on-failure' <<<"$rendered"; then
    echo 'No CPU limits, and everything must come back after a reboot.' >&2
    return 1
  fi
}

check_migrations() {
  local name="botparty-migration-test-$$" port
  # shellcheck disable=SC2064 # the name is fixed here
  trap "docker rm -fv $name >/dev/null 2>&1" EXIT
  docker run -d --name "$name" -p 127.0.0.1::5432 -e POSTGRES_USER=botparty -e POSTGRES_PASSWORD=test \
    -e POSTGRES_DB=migration_test --tmpfs /var/lib/postgresql \
    postgres:18-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15 >/dev/null
  port="$(docker port "$name" 5432/tcp | sed 's/.*://')"
  until docker exec "$name" pg_isready -h 127.0.0.1 -U botparty -d migration_test >/dev/null 2>&1; do sleep 1; done
  docker exec "$name" createdb -U botparty migration_test_upgrade
  MIGRATION_TEST_DATABASE_URL="postgresql://botparty:test@127.0.0.1:${port}/migration_test?schema=public" \
    node scripts/verify-prisma-migrations.mjs
}

check_openapi() {
  pnpm --filter @botparty/api build
  node apps/api/dist/openapi/export-openapi.js "$LOGS/openapi.json"
  diff -u docs/openapi.json "$LOGS/openapi.json" || {
    echo 'docs/openapi.json is out of date. Run: pnpm openapi:export' >&2
    return 1
  }
}

check_monitoring() {
  local prometheus='prom/prometheus:v3.13.1@sha256:3c42b892cf723fa54d2f262c37a0e1f80aa8c8ddb1da7b9b0df9455a35a7f893'
  local alertmanager='prom/alertmanager:v0.28.1@sha256:27c475db5fb156cab31d5c18a4251ac7ed567746a2483ff264516437a39b15ba'
  local address
  docker run --rm --entrypoint /bin/sh -v "$PWD/docker/prometheus:/etc/prometheus:ro" -w /etc/prometheus "$prometheus" -ec '
    mkdir -p /tmp/secrets && promtool check rules alerts.yml && promtool test rules alerts.test.yml
    promtool check config --syntax-only prometheus.yml'
  for address in '' 'https://alerts.example.com/botparty'; do
    printf '%s' "$address" > "$LOGS/webhook"
    docker run --rm -v "$PWD/docker/alertmanager:/etc/alertmanager:ro" \
      -v "$LOGS/webhook:/run/secrets/alertmanager_webhook_url:ro" \
      --entrypoint /bin/sh "$alertmanager" /etc/alertmanager/entrypoint.sh --check
  done
}

# ─── Run ────────────────────────────────────────────────────────

echo 'Preparing'
in_background prepare prepare
wait_for_all
((${#FAILED[@]})) && finish

echo 'Checking'
in_background code check_code
in_background tests pnpm exec turbo run test --continue --output-logs=errors-only
in_background scripts check_scripts
in_background compose check_compose
if [[ "$FULL" == true ]]; then
  in_background migrations check_migrations
  in_background postgres ./scripts/test-postgres-18-upgrade.sh
  in_background openapi check_openapi
  in_background monitoring check_monitoring
  in_background encryption ./scripts/test-backup-crypto.sh
  # Needs nothing from the other checks, and everything below needs it.
  export APP_VERSION="check-$$"
  in_background images env E2E_BUILD_ONLY=true ./scripts/test-e2e-docker.sh
fi
wait_for_all

if [[ "$FULL" == true ]]; then
  if ((${#FAILED[@]} == 0)); then
    echo 'Testing the running site'
    export E2E_SKIP_BUILD=true
    in_background budgets ./scripts/test-e2e-docker.sh --budgets
    in_background browsers env E2E_LOG_DIR="$LOGS/e2e" ./scripts/test-e2e-parallel.sh
    in_background client ./scripts/test-client-server.sh
    in_background update env -u APP_VERSION ./scripts/test-operations.sh update
    in_background restore env -u APP_VERSION ./scripts/test-operations.sh restore
    in_background development ./scripts/smoke-dev-compose.sh
    wait_for_all
  fi
  docker image rm "botparty-api:$APP_VERSION" "botparty-web:$APP_VERSION" "botparty-arena:$APP_VERSION" "botparty-web-builder:$APP_VERSION" >/dev/null 2>&1
fi

finish
