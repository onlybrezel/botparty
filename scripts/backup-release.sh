#!/usr/bin/env bash
# Saves database, pictures, recordings, .env and secrets in one encrypted file.
# Usage: backup-release.sh [folder]
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
# shellcheck source=scripts/env.sh
. scripts/env.sh
umask 077

OUTPUT_DIR="${1:-data/backups}"
NODE_IMAGE="node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33"
BUCKETS=(botparty-thumbnails botparty-recordings)
SECRET_DIR="${BOTPARTY_SECRET_DIR:-$(env_value BOTPARTY_SECRET_DIR)}"
SECRET_DIR="${SECRET_DIR:-docker/secrets}"
KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-$(env_value BACKUP_ENCRYPTION_KEY_FILE)}"
KEY_FILE="${KEY_FILE:-$SECRET_DIR/backup_encryption_key}"
KEEP_DAYS="$(env_value BACKUP_RETENTION_DAYS)"
KEEP_DAYS="${KEEP_DAYS:-30}"

die() { printf '%s\n' "$*" >&2; exit 1; }
[[ -s "$KEY_FILE" ]] || die "The backup key $KEY_FILE is missing. Run: ./ops.sh setup"
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || die 'BACKUP_RETENTION_DAYS must be a number.'
grep -q '@postgres:5432/' "$SECRET_DIR/api_database_url" \
  || die 'The database is not the one in this installation. Back it up where it runs.'
KEY_FILE="$(realpath "$KEY_FILE")"

mkdir -p "$OUTPUT_DIR"
OUTPUT_DIR="$(realpath "$OUTPUT_DIR")"
WORK="$(mktemp -d "$OUTPUT_DIR/.work-XXXXXX")"
SUCCEEDED=0

# Read by the monitoring profile: age of the last backup and of the certificate.
write_metrics() {
  local certificate=docker/nginx/ssl/fullchain.pem configured=0 expiry=0 enddate metrics=data/metrics
  if [[ -r "$certificate" ]]; then
    configured=1
    enddate="$(openssl x509 -in "$certificate" -noout -enddate 2>/dev/null || true)"
    [[ -z "$enddate" ]] || expiry="$(date -d "${enddate#notAfter=}" +%s 2>/dev/null || printf 0)"
  fi
  if ! mkdir -p "$metrics" 2>/dev/null || [[ ! -w "$metrics" ]]; then return 0; fi
  chmod 755 "$metrics"
  {
    printf 'botparty_backup_last_run_success %s\n' "$SUCCEEDED"
    printf 'botparty_tls_certificate_configured %s\n' "$configured"
    printf 'botparty_tls_certificate_expiry_unixtime_seconds %s\n' "$expiry"
  } > "$metrics/.last-run.$$"
  chmod 644 "$metrics/.last-run.$$"
  mv "$metrics/.last-run.$$" "$metrics/backup-last-run.prom"
  [[ "$SUCCEEDED" == 1 ]] || return 0
  printf 'botparty_backup_last_success_unixtime_seconds %s\n' "$(date +%s)" > "$metrics/.last-success.$$"
  chmod 644 "$metrics/.last-success.$$"
  mv "$metrics/.last-success.$$" "$metrics/backup-last-success.prom"
}

finish() {
  local code=$?
  rm -rf "$WORK"
  write_metrics || true
  exit "$code"
}
trap finish EXIT

NAME="botparty-release-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
mkdir -p "$WORK/objects" "$WORK/config/secrets" "$WORK/config/ssl"

echo 'Saving the database'
docker compose exec -T postgres pg_dump -U botparty -d botparty --format=custom --no-owner --no-privileges \
  > "$WORK/database.dump"
POSTGRES_VERSION="$(docker compose exec -T postgres psql -U botparty -d botparty -XAtc 'SHOW server_version_num')"

echo 'Saving pictures and recordings'
for bucket in "${BUCKETS[@]}"; do mkdir -p "$WORK/objects/$bucket"; done
# shellcheck disable=SC2016 # expanded inside the container
docker compose run --rm --no-deps -T --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$WORK/objects:/objects" --entrypoint /bin/sh object-storage-init -euc '
    export AWS_SECRET_ACCESS_KEY="$(cat /run/secrets/object_storage_secret_access_key)"
    for bucket in "$@"; do
      aws --endpoint-url http://seaweedfs:8333 s3 sync --only-show-errors "s3://$bucket" "/objects/$bucket"
    done' sh "${BUCKETS[@]}" </dev/null

echo 'Saving settings and secrets'
cp .env "$WORK/config/env"
find "$SECRET_DIR" -maxdepth 1 -type f ! -name backup_encryption_key ! -name .gitkeep -exec cp {} "$WORK/config/secrets/" \;
find docker/nginx/ssl -maxdepth 1 -name '*.pem' -exec cp {} "$WORK/config/ssl/" \;

(
  cd "$WORK"
  find database.dump objects config -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
)

run_node() {
  docker run --rm --network none --user "$(id -u):$(id -g)" \
    --security-opt no-new-privileges:true --cap-drop ALL \
    -v "$ROOT/scripts:/scripts:ro" -v "$WORK:/backup" "$@"
}

echo 'Encrypting'
run_node -e BACKUP_CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  -e BACKUP_GIT_COMMIT="$(git rev-parse HEAD 2>/dev/null || printf unknown)" \
  -e BACKUP_APP_VERSION="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' package.json)" \
  -e BACKUP_BUCKETS="${BUCKETS[*]}" -e BACKUP_POSTGRES_VERSION_NUM="$POSTGRES_VERSION" \
  "$NODE_IMAGE" node /scripts/write-backup-manifest.mjs /backup/manifest.json
tar -C "$WORK" -czf "$WORK/$NAME" manifest.json SHA256SUMS database.dump objects config
run_node -v "$KEY_FILE:/key:ro" "$NODE_IMAGE" \
  node /scripts/backup-crypto.mjs encrypt "/backup/$NAME" "/backup/$NAME.enc" /key

ARCHIVE="$OUTPUT_DIR/$NAME.enc"
mv "$WORK/$NAME.enc" "$ARCHIVE"
(cd "$OUTPUT_DIR" && sha256sum "$NAME.enc" > "$NAME.enc.sha256")
find "$OUTPUT_DIR" -maxdepth 1 -name 'botparty-release-*.tar.gz.enc*' -mtime "+$KEEP_DAYS" -delete
SUCCEEDED=1

cat <<TEXT

Backup saved: $ARCHIVE
Copy it to another computer. It can only be opened with this key:
  $KEY_FILE
Keep a copy of the key in a safe place away from this server, for example in a password manager.
TEXT
