#!/usr/bin/env bash
# Runs a BotParty server. ./ops.sh without a command shows what it can do.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=scripts/env.sh
. scripts/env.sh

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die() { printf '\n%s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'TEXT'
./ops.sh setup            Answer a few questions; run again to change them
./ops.sh start            Build and start BotParty
./ops.sh stop             Stop everything (data is kept)
./ops.sh update           Get the new version, back up, build and restart
./ops.sh backup [folder]  Save an encrypted backup (default: data/backups)
./ops.sh restore <file>   Replace all data with a backup (--test only checks the file)
./ops.sh check            Look for problems
TEXT
}

need_setup() {
  [[ -f .env ]] || die 'Not set up yet. Run: ./ops.sh setup'
}

is_local() {
  [[ "$(env_value COMPOSE_FILE)" == *docker-compose.dev.yml* ]]
}

secret_dir() {
  local dir
  dir="$(env_value BOTPARTY_SECRET_DIR)"
  printf '%s' "${dir:-docker/secrets}"
}

site_domain() {
  local domain url
  domain="$(env_value DOMAIN)"
  if [[ -z "$domain" ]]; then
    url="$(env_value APP_URL)"
    domain="${url#*://}"
    domain="${domain%%[/:]*}"
  fi
  printf '%s' "$domain"
}

# ─── check ──────────────────────────────────────────────────────

PROBLEMS=0
ok() { printf '  ok       %s\n' "$*"; }
note() { printf '  note     %s\n' "$*"; }
problem() { printf '  PROBLEM  %s\n' "$*"; PROBLEMS=$((PROBLEMS + 1)); }

check_secrets() {
  local dir name missing=()
  dir="$(secret_dir)"
  for name in db_password api_database_url redis_password object_storage_secret_access_key jwt_secret \
    jwt_refresh_secret robot_jwt_secret webhook_secret_encryption_key payout_destination_encryption_key \
    livekit_api_secret metrics_password backup_encryption_key; do
    [[ -s "$dir/$name" ]] || missing+=("$name")
  done
  if ((${#missing[@]})); then
    problem "Missing in $dir: ${missing[*]}. Run ./ops.sh setup, or bring them back from a backup."
  else
    ok 'Secrets'
  fi
}

check_storage() {
  local name value
  for name in THUMBNAIL_S3_ENDPOINT LIVEKIT_RECORDINGS_S3_ENDPOINT; do
    value="$(env_value "$name")"
    if [[ -n "$value" && "$value" != http://seaweedfs:8333 ]]; then
      problem "$name in .env points to other storage. Pictures and recordings are now always kept on this server. Copy the files over and remove the line."
    fi
  done
}

# An own copy from an older version would hide the one that belongs to this version.
check_video_settings() {
  local source
  source="$(docker compose config livekit-config 2>/dev/null \
    | grep -B 1 'target: /scripts/render-livekit-config.mjs' | sed -n 's/^ *source: //p')"
  if [[ -n "$source" && "$source" != "$PWD/scripts/render-livekit-config.mjs" ]]; then
    problem "docker-compose.override.yml replaces render-livekit-config.mjs with $source. Remove those lines, BotParty brings its own."
  fi
}

check_certificate() {
  local certificate=docker/nginx/ssl/fullchain.pem key=docker/nginx/ssl/privkey.pem domain="$1" subject own renewable=problem
  own="$(env_value NGINX_CONF)"
  if [[ -n "$own" ]] && grep -qs 'nginx-upstreams' "$own"; then
    problem "$own is for an older version. Set NGINX_CONF=./docker/nginx/nginx.conf in .env if another web server provides HTTPS, otherwise remove the line."
    return
  fi
  if [[ "$(env_value NGINX_CONF)" == ./docker/nginx/nginx.conf ]]; then
    note 'nginx.conf without HTTPS is selected. Another server must provide HTTPS.'
    return
  fi
  if [[ ! -s "$certificate" || ! -s "$key" ]]; then
    problem 'No certificate in docker/nginx/ssl. Run: ./ops.sh setup'
    return
  fi
  if [[ "$(openssl x509 -in "$certificate" -noout -pubkey 2>/dev/null)" != "$(openssl pkey -in "$key" -pubout 2>/dev/null)" ]]; then
    problem 'privkey.pem does not belong to fullchain.pem in docker/nginx/ssl.'
    return
  fi
  # Let's Encrypt can only renew it while BotParty runs, so this must not keep it from starting.
  [[ ",$(env_value COMPOSE_PROFILES)," == *,letsencrypt,* ]] && renewable=note
  subject="$(openssl x509 -in "$certificate" -noout -subject)"
  if [[ "$subject" == *'BotParty temporary'* ]]; then
    note 'Temporary certificate, browsers show a warning. Let'\''s Encrypt replaces it once the domain points here: docker compose logs certbot'
  elif ! openssl x509 -in "$certificate" -noout -checkend 0 >/dev/null; then
    "$renewable" 'The certificate has expired. See: docker compose logs certbot'
  elif ! openssl x509 -in "$certificate" -noout -checkhost "$domain" | grep 'does match' >/dev/null; then
    "$renewable" "The certificate is not for $domain."
  elif ! openssl x509 -in "$certificate" -noout -checkend 1209600 >/dev/null; then
    "$renewable" 'The certificate expires within two weeks. See: docker compose logs certbot'
  else
    ok "Certificate, $(openssl x509 -in "$certificate" -noout -enddate | sed 's/notAfter=/valid until /')"
  fi
}

check_settings() {
  local domain name value result
  domain="$(site_domain)"
  if is_local; then
    ok 'Only on this computer: http://localhost:3000'
  elif [[ -z "$domain" ]]; then
    problem 'DOMAIN is missing in .env. Run: ./ops.sh setup'
  else
    ok "Domain $domain"
    check_certificate "$domain"
    for name in SMTP_HOST:SMTP_HOST ADMIN_EMAIL:SEED_ADMIN_EMAIL LEGAL_NAME:NEXT_PUBLIC_LEGAL_OPERATOR_NAME \
      LEGAL_ADDRESS:NEXT_PUBLIC_LEGAL_OPERATOR_ADDRESS; do
      value="$(env_value "${name%%:*}")"
      [[ -n "$value" ]] || value="$(env_value "${name##*:}")"
      [[ -n "$value" ]] || problem "${name%%:*} is missing in .env. Run: ./ops.sh setup"
    done
  fi
  # Named network interfaces need Docker 28.1.
  result="$(docker version --format '{{.Server.APIVersion}}' 2>/dev/null || true)"
  if [[ -z "$result" ]]; then
    problem 'Docker does not answer. Is it running, and may you use it?'
  elif [[ "$(printf '%s\n' 1.49 "$result" | sort -V | head -n 1)" != 1.49 ]]; then
    problem 'Docker is too old. Please install Docker Engine 28.1 or newer.'
  fi
  check_secrets
  check_storage
  check_video_settings
  if result="$(docker compose config --quiet 2>&1)"; then ok 'Docker settings'; else problem "Docker settings: $result"; fi
  if ! grep -qE '^(COMPOSE_PROFILES|COMPOSE_FILE)=' .env; then
    note '.env is from an older version. It keeps working; ./ops.sh setup shortens it.'
  fi
}

check_running() {
  local name state health bad=0 any=0
  while IFS='|' read -r name state health; do
    [[ -n "$name" ]] || continue
    any=1
    case "$name:$state:$health" in
      livekit-config:* | object-storage-init:* | migrate:*) continue ;;
      *:running:unhealthy | *:exited:* | *:restarting:* | *:dead:*)
        problem "$name is ${health:-$state}. See: docker compose logs $name"
        bad=1
        ;;
    esac
  done < <(docker compose ps --all --format '{{.Service}}|{{.State}}|{{.Health}}')
  if ((any == 0)); then note 'Not running. Start with: ./ops.sh start'; elif ((bad == 0)); then ok 'All services are running'; fi
}

check_disk_and_backup() {
  local free newest
  free="$(df -Pk . | awk 'NR == 2 { print int($4 / 1048576) }')"
  if ((free < 5)); then problem "Only ${free} GB of disk space left."; else ok "${free} GB of disk space left"; fi
  newest="$(find data/backups -name 'botparty-release-*.enc' -mtime -8 2>/dev/null | head -n 1 || true)"
  if [[ -n "$newest" ]]; then ok 'Backup from the last week found'; else note 'No backup from the last week in data/backups. Create one: ./ops.sh backup'; fi
}

run_check() {
  need_setup
  check_settings
  check_disk_and_backup
  check_running
  say ''
  ((PROBLEMS == 0)) || die "$PROBLEMS problem(s) found."
  say 'No problems found.'
}

require_good_settings() {
  local result
  need_setup
  env_correct
  result="$(check_settings; printf 'count=%s' "$PROBLEMS")"
  [[ "$result" == *count=0 ]] && return 0
  grep PROBLEM <<<"$result" >&2 || true
  die 'The running server was not changed.'
}

# ─── start, stop, update ────────────────────────────────────────

wait_healthy() {
  local service="$1" id state='' second
  for ((second = 0; second < 180; second++)); do
    id="$(docker compose ps -q "$service" 2>/dev/null | head -n 1 || true)"
    if [[ -n "$id" ]]; then
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)"
      [[ "$state" == healthy ]] && return 0
    fi
    sleep 1
  done
  printf '%s did not become ready (%s).\n' "$service" "${state:-not started}" >&2
  docker compose logs --no-color --tail 40 "$service" >&2 || true
  return 1
}

# Compose leaves containers of a switched-off profile running.
remove_switched_off() {
  local wanted known service off=()
  wanted="$(docker compose config --services)"
  known="$(docker compose --profile '*' config --services)"
  while IFS= read -r service; do
    # Containers of services that no longer exist go with --remove-orphans.
    if grep -qx "$service" <<<"$known" && ! grep -qx "$service" <<<"$wanted"; then off+=("$service"); fi
  done < <(docker compose --profile '*' ps --all --services 2>/dev/null || true)
  ((${#off[@]} == 0)) || docker compose --profile '*' rm -sf "${off[@]}" >/dev/null
}

# The API reads the mail password only when it starts.
renew_mail_password() {
  local api started
  api="$(docker compose ps -q api 2>/dev/null)"
  [[ -n "$api" ]] || return 0
  started="$(docker inspect -f '{{.State.StartedAt}}' "$api")"
  if (($(stat -c %Y "$(secret_dir)/smtp_password") > $(date -d "$started" +%s))); then
    docker compose rm -sf api
  fi
}

start_services() {
  mkdir -p data/metrics
  remove_switched_off
  renew_mail_password
  docker compose up -d --no-build --remove-orphans || return 1
  wait_healthy web || return 1
  is_local || wait_healthy nginx
}

show_address() {
  if is_local; then say 'BotParty is running: http://localhost:3000'; else say "BotParty is running: https://$(site_domain)"; fi
}

run_start() {
  require_good_settings
  step 'Building (the first time takes a few minutes)'
  docker compose build
  step 'Starting'
  start_services || die 'BotParty did not start. The messages above show why.'
  say ''
  show_address
}

run_stop() {
  docker compose --profile '*' down --remove-orphans
}

# Tells open browsers and robots to reconnect in a moment.
announce_update() {
  local payload
  payload="{\"event\":\"server:shutdown\",\"data\":{\"message\":\"BotParty is being updated and will be back in a moment.\",\"reason\":\"update\",\"scope\":\"app\",\"retryAfterMs\":25000,\"ts\":$(date +%s)000}}"
  # shellcheck disable=SC2016 # expanded inside the container
  docker compose exec -T redis sh -c \
    'REDISCLI_AUTH="$(cat /run/secrets/redis_password)" redis-cli --no-auth-warning PUBLISH ws:system:shutdown "$1"' \
    sh "$payload" >/dev/null
}

keep_running_images() {
  local service id tag
  tag="$(env_value APP_VERSION)"
  tag="${tag:-local}"
  for service in api web arena; do
    id="$(docker compose ps -q "$service" 2>/dev/null | head -n 1 || true)"
    [[ -n "$id" ]] || continue
    # A second build of the same version takes the name away, and Docker then forgets the running image.
    docker tag "$(docker inspect -f '{{.Image}}' "$id")" "botparty-$service:previous" 2>/dev/null \
      || docker tag "botparty-$service:$tag" "botparty-$service:previous" \
      || say "  No copy of the running $service was kept."
  done
}

use_previous_images() {
  local service tag services=(api web)
  tag="$(env_value APP_VERSION)"
  tag="${tag:-local}"
  # Installations from before the game have no earlier copy of it.
  docker image inspect botparty-arena:previous >/dev/null 2>&1 && services+=(arena)
  for service in "${services[@]}"; do
    docker image inspect "botparty-$service:previous" >/dev/null 2>&1 || return 1
    docker tag "botparty-$service:previous" "botparty-$service:$tag"
  done
  docker compose up -d --no-build --no-deps --force-recreate "${services[@]}" nginx
  wait_healthy api && wait_healthy web && wait_healthy nginx
}

run_update() {
  need_setup
  local before
  before="$(git rev-parse HEAD)"
  step 'Getting the new version'
  git pull --ff-only || die 'git pull did not work. Nothing was changed on the running server.'
  # Continue with the version of this script that was just fetched.
  UPDATE_FROM="$before" exec ./ops.sh apply-update
}

run_apply_update() {
  if ! is_local && ! grep -q '^COMPOSE_PROFILES=' .env; then
    env_set COMPOSE_PROFILES "$(earlier_profiles)"
  fi
  require_good_settings
  local running=false
  [[ -n "$(docker compose ps -q api 2>/dev/null)" ]] && running=true

  step 'Building the new version'
  is_local || keep_running_images
  docker compose build
  # Downloaded now, so the website is not away for that long.
  docker compose pull --quiet --ignore-buildable --policy missing

  if [[ "$running" == true ]]; then
    step 'Backing up'
    ./scripts/backup-release.sh || die 'The backup failed, so nothing was updated.'
    announce_update || say 'Visitors could not be told about the restart.'
    sleep 3
  fi

  step 'Starting the new version'
  # Both read files from this folder and only see new versions of them when recreated.
  is_local || docker compose rm -sf nginx >/dev/null
  if [[ -n "${UPDATE_FROM:-}" ]] && ! git diff --quiet "$UPDATE_FROM" HEAD -- scripts/render-livekit-config.mjs; then
    docker compose rm -sf livekit >/dev/null
  fi
  if ! start_services; then
    if [[ "$running" == true ]] && ! is_local; then
      step 'The new version did not start. Going back to the previous one'
      use_previous_images || die 'The previous version did not start either. Restore the backup shown above with: ./ops.sh restore <file>'
      die 'The previous version is running again. The messages above show what went wrong.'
    fi
    die 'BotParty did not start. The messages above show why.'
  fi
  docker image prune -f --filter label=botparty.image >/dev/null 2>&1 || true
  say ''
  show_address
}

case "${1:-}" in
  setup) exec ./setup-env.sh ;;
  start) run_start ;;
  stop) run_stop ;;
  update) run_update ;;
  apply-update) run_apply_update ;;
  backup) need_setup; shift; exec ./scripts/backup-release.sh "$@" ;;
  restore) shift; exec ./scripts/restore-release.sh "$@" ;;
  check) run_check ;;
  '' | -h | --help | help) usage ;;
  *) usage >&2; die "Unknown command: $1" ;;
esac
