#!/usr/bin/env bash
# Puts a backup back: database, pictures, recordings, .env and secrets.
# Usage: restore-release.sh [--yes] [--test] <file.enc>
#   --yes   do not ask before replacing the data
#   --test  only check that the backup can be opened and loaded
set -euo pipefail

START_DIR="$PWD"
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
# shellcheck source=scripts/env.sh
. scripts/env.sh
umask 077

NODE_IMAGE="node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33"
POSTGRES_IMAGE="postgres:18-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15"

die() { printf '%s\n' "$*" >&2; exit 1; }
YES=false
TEST=false
ARCHIVE=''
for argument in "$@"; do
  case "$argument" in
    --yes) YES=true ;;
    --test) TEST=true ;;
    -*) die "Unknown option: $argument" ;;
    *) ARCHIVE="$argument" ;;
  esac
done
[[ -n "$ARCHIVE" ]] || die 'Usage: ./ops.sh restore [--test] <file>'
[[ "$ARCHIVE" == /* ]] || ARCHIVE="$START_DIR/$ARCHIVE"
[[ -r "$ARCHIVE" ]] || die "Cannot read $ARCHIVE"

SECRET_DIR="${BOTPARTY_SECRET_DIR:-$(env_value BOTPARTY_SECRET_DIR)}"
SECRET_DIR="${SECRET_DIR:-docker/secrets}"
KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-$(env_value BACKUP_ENCRYPTION_KEY_FILE)}"
KEY_FILE="${KEY_FILE:-$SECRET_DIR/backup_encryption_key}"
[[ -s "$KEY_FILE" ]] || die "The backup key is missing. Put it into $SECRET_DIR/backup_encryption_key and try again."
KEY_FILE="$(realpath "$KEY_FILE")"

mkdir -p data
WORK="$(mktemp -d "$ROOT/data/.restore-XXXXXX")"
TEST_DATABASE="botparty-restore-test-$$"
ASIDE=''
SAVED=''

finish() {
  local code=$?
  docker rm -fv "$TEST_DATABASE" >/dev/null 2>&1 || true
  if ((code != 0)) && [[ -n "$ASIDE" ]]; then
    put_config "$ASIDE"
    use_current_password || true
    echo 'The restore failed. Settings and secrets are back as they were; the old data was not replaced.' >&2
  fi
  if ((code != 0)) && [[ -n "$SAVED" ]]; then
    echo 'The database is restored, but the rest is not finished. Run the same command again.' >&2
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap finish EXIT

# Copies env, secrets and certificates from a folder to where they are used.
put_config() {
  local from="$1"
  if [[ -f "$from/env" ]]; then cp "$from/env" .env; chmod 600 .env; fi
  mkdir -p "$SECRET_DIR"
  find "$from/secrets" -maxdepth 1 -type f -exec cp {} "$SECRET_DIR/" \;
  find "$SECRET_DIR" -maxdepth 1 -type f ! -name .gitkeep -exec chmod 600 {} +
  for name in metrics_password alertmanager_webhook_url; do
    if [[ -f "$SECRET_DIR/$name" ]]; then chmod 640 "$SECRET_DIR/$name"; fi
  done
  for name in "$from"/ssl/*.pem; do
    if [[ -f "$name" ]]; then install -m 640 "$name" docker/nginx/ssl/; fi
  done
}

sql() { docker compose exec -T postgres psql -qX -v ON_ERROR_STOP=1 -U botparty -d postgres; }
# A database that already exists keeps its password, so it is set to the one in the secret file.
use_current_password() {
  sql <<'SQL'
\set password `cat /run/secrets/db_password`
ALTER USER botparty PASSWORD :'password';
SQL
}

if [[ -f "$ARCHIVE.sha256" ]]; then
  (cd "$(dirname "$ARCHIVE")" && sha256sum --quiet -c "$(basename "$ARCHIVE").sha256") || die 'The backup file is damaged.'
fi
echo 'Opening the backup'
docker run --rm --network none --user "$(id -u):$(id -g)" \
  --security-opt no-new-privileges:true --cap-drop ALL \
  -v "$ROOT/scripts:/scripts:ro" -v "$WORK:/restore" -v "$ARCHIVE:/source.enc:ro" -v "$KEY_FILE:/key:ro" \
  "$NODE_IMAGE" node /scripts/backup-crypto.mjs decrypt /source.enc /restore/archive.tar.gz /key 2>/dev/null \
  || die 'The backup cannot be opened: wrong key or damaged file.'
tar -C "$WORK" -xzf "$WORK/archive.tar.gz"
rm "$WORK/archive.tar.gz"
(cd "$WORK" && sha256sum --quiet -c SHA256SUMS) || die 'The backup file is damaged.'
sed -n 's/^  "createdAt": "\(.*\)",$/Backup from \1/p' "$WORK/manifest.json"

if [[ "$TEST" == true ]]; then
  echo 'Loading the database into a temporary container'
  docker run -d --name "$TEST_DATABASE" --network none -e POSTGRES_USER=botparty -e POSTGRES_HOST_AUTH_METHOD=trust \
    "$POSTGRES_IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    # shellcheck disable=SC2016 # expanded inside the container
    if docker exec "$TEST_DATABASE" sh -c 'test "$(head -n 1 "$PGDATA/postmaster.pid")" = 1 && pg_isready -qU botparty' 2>/dev/null; then break; fi
    sleep 1
  done
  docker exec -i "$TEST_DATABASE" pg_restore --exit-on-error --no-owner --no-privileges -U botparty -d botparty < "$WORK/database.dump"
  printf 'The backup is good: %s users, %s robots, %s files.\n' \
    "$(docker exec "$TEST_DATABASE" psql -U botparty -XAtc 'SELECT count(*) FROM users')" \
    "$(docker exec "$TEST_DATABASE" psql -U botparty -XAtc 'SELECT count(*) FROM robots')" \
    "$(find "$WORK/objects" -type f | wc -l)"
  exit 0
fi

if [[ ! -d "$WORK/config" && ! -f .env ]]; then
  die 'This older backup has no settings. Bring back .env and docker/secrets first, then try again.'
fi
if [[ "$YES" != true ]]; then
  printf 'This replaces all current data, settings and secrets. Type "restore" to go on: '
  IFS= read -r answer || answer=''
  [[ "$answer" == restore ]] || die 'Nothing was changed.'
fi

echo 'Stopping BotParty'
[[ ! -f .env ]] || docker compose --profile '*' down --remove-orphans

if [[ -d "$WORK/config" ]]; then
  ASIDE="data/before-restore-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$ASIDE/secrets" "$ASIDE/ssl"
  [[ ! -f .env ]] || cp .env "$ASIDE/env"
  find "$SECRET_DIR" -maxdepth 1 -type f ! -name .gitkeep -exec cp {} "$ASIDE/secrets/" \;
  find docker/nginx/ssl -maxdepth 1 -name '*.pem' -exec cp {} "$ASIDE/ssl/" \;
  put_config "$WORK/config"
  [[ -s "$SECRET_DIR/backup_encryption_key" ]] || cp "$KEY_FILE" "$SECRET_DIR/backup_encryption_key"
  [[ "$(id -g)" == "$(env_value BOTPARTY_SECRET_GID)" || "$(id -g)" == 1000 ]] || env_set BOTPARTY_SECRET_GID "$(id -g)"
fi

echo 'Loading the database'
wait_healthy() {
  for _ in $(seq 1 120); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q "$1")" 2>/dev/null)" == healthy ]] && return 0
    sleep 1
  done
  die "$1 did not start. See: docker compose logs $1"
}
docker compose up -d --no-deps postgres seaweedfs
wait_healthy postgres
wait_healthy seaweedfs
use_current_password
sql <<'SQL'
DROP DATABASE IF EXISTS botparty_restore;
CREATE DATABASE botparty_restore;
SQL
docker compose exec -T postgres pg_restore --exit-on-error --no-owner --no-privileges -U botparty -d botparty_restore < "$WORK/database.dump"

sql <<'SQL'
DROP DATABASE IF EXISTS botparty WITH (FORCE);
ALTER DATABASE botparty_restore RENAME TO botparty;
SQL
# From here on the data is replaced, so the restored settings must stay.
SAVED="$ASIDE"
ASIDE=''

echo 'Copying pictures and recordings'
docker compose run --rm --no-deps -T object-storage-init </dev/null
# shellcheck disable=SC2016 # expanded inside the container
docker compose run --rm --no-deps -T -v "$WORK/objects:/objects:ro" --entrypoint /bin/sh object-storage-init -euc '
  export AWS_SECRET_ACCESS_KEY="$(cat /run/secrets/object_storage_secret_access_key)"
  for folder in /objects/*/; do
    bucket="$(basename "$folder")"
    aws --endpoint-url http://seaweedfs:8333 s3 sync --only-show-errors --delete "$folder" "s3://$bucket"
  done' </dev/null

# Queues and sign-in limits from before do not fit the restored data.
docker compose run --rm --no-deps -T --entrypoint /bin/sh redis -c 'rm -rf /data/*' </dev/null

./ops.sh start
echo ''
echo 'The backup is restored.'
[[ -z "$SAVED" ]] || echo "The settings and secrets from before are in $SAVED."
