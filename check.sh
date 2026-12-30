#!/usr/bin/env bash
# ./check.sh         lint, types, unit tests and scripts (under a minute)
# ./check.sh --full  also migrations, production images, browser tests,
#                    installation, backup and restore
#
# "unchanged" means: passed before with exactly these files. TURBO_FORCE=true runs everything again.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
FULL=false
case "${1:-}" in
  '') ;;
  --full) FULL=true ;;
  *) echo 'Usage: ./check.sh [--full]' >&2; exit 64 ;;
esac
if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] < 501)); then echo 'check.sh needs bash 5.1 or newer.' >&2; exit 69; fi

LOGS="$(mktemp -d "${TMPDIR:-/tmp}/botparty-check-XXXXXX")"
export APP_VERSION="check-$$"
STATE="$(git rev-parse --short HEAD)"
[[ -z "$(git status --porcelain)" ]] || STATE+=' with uncommitted changes'
declare -A RUNNING=() # process id to name
QUEUE=() # name, command, name, command...
LIMIT=$(($(nproc) / 2 > 2 ? $(nproc) / 2 : 2)) # parts at the same time
FAILED=()
SKIPPED=()

# ─── Running parts next to each other ───────────────────────────

# start NAME COMMAND... waits in the queue while the computer is busy
start() {
  QUEUE+=("$1" "${*:2}")
  launch
}

launch() {
  while ((${#QUEUE[@]} && ${#RUNNING[@]} < LIMIT)); do
    launch_one "${QUEUE[@]:0:2}"
    QUEUE=("${QUEUE[@]:2}")
  done
}

launch_one() {
  local name="$1" command="$2"
  # Its own process group, so that everything below it can be stopped.
  set -m
  (
    set -e
    SECONDS=0
    # shellcheck disable=SC2086
    $command # no part has an argument with spaces
    echo "$SECONDS" > "$LOGS/$name.seconds"
  ) > "$LOGS/$name.log" 2>&1 &
  set +m
  RUNNING[$!]="$name"
}

# Waits for the next part to end and leaves its name in DONE.
wait_for_one() {
  local pid code=0 log note
  wait -n -p pid "${!RUNNING[@]}" || code=$?
  DONE="${RUNNING[$pid]}"
  unset "RUNNING[$pid]"
  launch
  log="$LOGS/$DONE.log"
  if ((code)); then
    printf '  FAILED     %-12s %s\n' "$DONE" "$log"
    tail -n 60 "$log"
    FAILED+=("$DONE")
    return 1
  fi
  note="$(sed -n 's/^Skipped: //p' "$log")"
  if [[ -n "$note" ]]; then
    printf '  SKIPPED    %-12s %s\n' "$DONE" "$note"
    SKIPPED+=("$DONE")
  elif sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^ *Cached: +([0-9]+) cached, \1 total' >/dev/null; then
    printf '  unchanged  %s\n' "$DONE"
  else
    printf '  ok         %-12s %ss\n' "$DONE" "$(<"$LOGS/$DONE.seconds")"
  fi
}

stop_all() {
  QUEUE=()
  local pid
  for pid in "${!RUNNING[@]}"; do kill -TERM -- "-$pid" 2>/dev/null; done
  # They still remove their containers.
  ((${#RUNNING[@]} == 0)) || wait "${!RUNNING[@]}" 2>/dev/null
  RUNNING=()
}

remove_images() {
  [[ "$FULL" == false ]] || docker image rm "botparty-api:$APP_VERSION" "botparty-web:$APP_VERSION" "botparty-arena:$APP_VERSION" >/dev/null 2>&1
}

# shellcheck disable=SC2317,SC2329 # called by the trap
interrupted() {
  trap '' INT TERM
  echo 'Stopping' >&2
  stop_all
  remove_images
  exit 130
}
trap interrupted INT TERM

# ─── Parts ──────────────────────────────────────────────────────

prepare() {
  pnpm install --frozen-lockfile --prefer-offline
  unchanged_or_run db:generate @botparty/shared#build
}

# Turbo leaves out what already passed with the same files.
unchanged_or_run() {
  pnpm exec turbo run "$@" --continue --output-logs=errors-only
}

check_scripts() {
  node --test scripts/*.test.mjs
  node scripts/check-env-parity.mjs
  if command -v shellcheck >/dev/null; then
    printf "%s\0" ./*.sh scripts/*.sh docker/*/*.sh | xargs -0 -n 1 -P 8 shellcheck -x -S warning
  else
    for file in ./*.sh scripts/*.sh docker/*/*.sh; do bash -n "$file"; done
    echo 'Skipped: shellcheck, it is not installed'
  fi
}

# Known security holes in packages. Never "unchanged", because reports appear without a change here.
check_packages() {
  local report
  report="$(timeout 60 pnpm audit --json 2>&1)" || true
  if ! grep -q '"vulnerabilities"' <<<"$report"; then
    printf '%s\n' "$report"
    echo 'Skipped: the package registry gave no answer'
    return
  fi
  pnpm audit --audit-level moderate
}

check_compose() {
  local compose=(docker compose --env-file /dev/null -f docker-compose.yml) rendered
  "${compose[@]}" config --quiet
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

browsers() {
  E2E_RESULT_DIR="$LOGS/$1-results" ./scripts/test-e2e-docker.sh "${@:2}"
}

# ─── Run ────────────────────────────────────────────────────────

echo 'Preparing'
start prepare prepare
if wait_for_one; then
  echo 'Checking'
  start code unchanged_or_run lint typecheck test test:openapi
  start scripts check_scripts
  start setup unchanged_or_run test:setup
  start compose check_compose
  if [[ "$FULL" == true ]]; then
    start packages check_packages
    start images env E2E_BUILD_ONLY=true ./scripts/test-e2e-docker.sh
    start migrations unchanged_or_run test:migrations
    start postgres unchanged_or_run test:postgres-upgrade
    start monitoring unchanged_or_run test:monitoring
    start update env -u APP_VERSION ./scripts/test-operations.sh update
    start restore env -u APP_VERSION pnpm exec turbo run test:restore --output-logs=errors-only
    start development unchanged_or_run test:development
  fi
fi

while ((${#RUNNING[@]})); do
  if ! wait_for_one; then
    # The long parts are not worth waiting for when a short one has already failed.
    case "$DONE" in
      code | scripts | setup | compose | images) [[ "$FULL" == false ]] || stop_all ;;
    esac
  elif [[ "$DONE" == images ]]; then
    export E2E_SKIP_BUILD=true
    start budgets ./scripts/test-web-budgets.sh
    start client ./scripts/test-client-server.sh
    start chromium-1 browsers chromium-1 --project=chromium --shard=1/2
    start chromium-2 browsers chromium-2 --project=chromium --shard=2/2
    start firefox browsers firefox --project=visual-chromium --project=firefox
    start webkit browsers webkit --project=webkit
  fi
done
remove_images

if ((${#FAILED[@]})); then
  printf '\nFailed: %s\nChecked: %s\nLogs: %s\n' "${FAILED[*]}" "$STATE" "$LOGS"
  exit 1
fi
rm -rf "$LOGS"
if ((${#SKIPPED[@]})); then
  printf '\nAll other checks passed in %ss. Skipped: %s\n' "$SECONDS" "${SKIPPED[*]}"
else
  printf '\nAll checks passed in %ss.\n' "$SECONDS"
fi
printf 'Checked: %s\n' "$STATE"
