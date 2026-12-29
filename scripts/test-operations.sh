#!/usr/bin/env bash
# Installs BotParty in a throwaway folder and runs through its whole life:
# setup, start with HTTPS, update, backup, restore into an empty folder, stop.
#   test-operations.sh update    the first half: certificate, passwords, update
#   test-operations.sh restore   the second half: backup, restore, stop
# Without a word both run at the same time, each with an installation of its own.
set -euo pipefail

if (($# == 0)); then
  "$0" update &
  first=$!
  "$0" restore &
  second=$!
  trap 'kill -TERM "$first" "$second" 2>/dev/null; wait; exit 130' INT TERM
  code=0
  wait "$first" || code=1
  wait "$second" || code=1
  exit "$code"
fi
PART="$1"
[[ "$PART" == update || "$PART" == restore ]] || { echo 'Usage: test-operations.sh [update|restore]' >&2; exit 64; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
NAME="botparty-ops-$$"
export APP_VERSION="ops-$$"
unset BOTPARTY_SECRET_DIR COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME
DOMAIN=robots.botparty.test

fail() { echo "Operations test: $*" >&2; exit 1; }
part() { printf '\n[%3ss] %s\n' "$SECONDS" "$*"; }

cleanup() {
  local code=$? copy
  trap '' INT TERM
  for copy in first second; do
    [[ -f "$WORK/$copy/.env" ]] || continue
    ((code == 0)) || (cd "$WORK/$copy" && docker compose ps -a && docker compose logs --no-color --tail 40) >&2 || true
    (cd "$WORK/$copy" && docker compose --profile '*' down -v --remove-orphans) >/dev/null 2>&1 || true
  done
  docker image rm "botparty-api:$APP_VERSION" "botparty-web:$APP_VERSION" "botparty-arena:$APP_VERSION" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

free_port() {
  node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })'
}
HTTP_PORT="$(free_port)"
HTTPS_PORT="$(free_port)"
# Free ports, and no real certificate for the made-up domain.
settings() {
  cat <<TEXT
COMPOSE_PROJECT_NAME=$NAME-$1
HTTP_HOST_PORT=$HTTP_PORT
HTTPS_HOST_PORT=$HTTPS_PORT
LIVEKIT_HTTP_HOST_PORT=$(free_port)
LIVEKIT_TCP_HOST_PORT=$(free_port)
LIVEKIT_UDP_HOST_PORT=$(free_port)
LIVEKIT_NODE_IP=127.0.0.1
COMPOSE_PROFILES=
TEXT
}
site() {
  curl --silent --show-error --insecure --max-time 15 --resolve "$DOMAIN:$HTTPS_PORT:127.0.0.1" "https://$DOMAIN:$HTTPS_PORT$1" "${@:2}"
}
status() { site "$1" -o /dev/null -w '%{http_code}' "${@:2}"; }
sql() { docker compose exec -T postgres psql -U botparty -XAtc "$1"; }
storage() {
  docker compose run --rm --no-deps -T --entrypoint /bin/sh object-storage-init -ec \
    "export AWS_SECRET_ACCESS_KEY=\"\$(cat /run/secrets/object_storage_secret_access_key)\"; $1" </dev/null 2>/dev/null
}
sign_in() {
  local origin="https://$DOMAIN" password
  password="$(<docker/secrets/seed_admin_password)"
  status /api/v1/auth/login -H 'content-type: application/json' -H "origin: $origin" \
    --data "{\"email\":\"admin@botparty.test\",\"password\":\"$password\"}"
}
answers() {
  printf '%s\n' "$DOMAIN" admin@botparty.test mail.botparty.test:587 mailer mail-password 'Test Operator' 'Test Street 1' Germany
}

# A folder with the current files, including changes that are not committed yet.
mkdir "$WORK/source"
(cd "$ROOT" && git ls-files -co --exclude-standard -z | while IFS= read -r -d '' file; do
  [[ -e "$file" ]] && printf '%s\0' "$file"
done | tar --null -cf - -T -) | tar -xf - -C "$WORK/source"
cd "$WORK/source"
# nginx looks for a new certificate once a minute. The test does not wait that long.
sed -i 's/CERTIFICATE_CHECK_SECONDS:-60/CERTIFICATE_CHECK_SECONDS:-1/' docker/nginx/entrypoint.sh
grep -q 'CERTIFICATE_CHECK_SECONDS:-1}' docker/nginx/entrypoint.sh || fail 'the certificate check cannot be shortened'
git init -q -b main
git -c user.name=test -c user.email=test@example.com add -A
git -c user.name=test -c user.email=test@example.com commit -qm 'Current version'
git clone -q "$WORK/source" "$WORK/first"

part 'Setup'
cd "$WORK/first"
answers | TERM=unknown ./ops.sh setup >/dev/null
settings first >> .env

part 'Start'
./ops.sh start
[[ "$(status /)" == 200 ]] || fail 'the website does not answer'
[[ "$(status /api/v1/health/ready)" == 200 ]] || fail 'the API does not answer'
[[ "$(sign_in)" == 20* ]] || fail 'the admin cannot sign in'
if [[ "$PART" == update ]]; then
# The API refuses video without a token, LiveKit refuses a wrong one with 401. The doubled path is what an address ending in /rtc leads to.
[[ "$(status /rtc/validate)" == 403 ]] || fail 'video without a token'
[[ "$(status '/rtc/validate?access_token=x')" == 401 ]] || fail 'video address'
[[ "$(status '/rtc/rtc/validate?access_token=x')" == 401 ]] || fail 'video address of older installations'
[[ "$(status '/rtc/v1/validate?access_token=x')" == 401 ]] || fail 'video address of newer clients'
[[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HTTP_PORT/")" == 301 ]] || fail 'HTTP does not lead to HTTPS'
[[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HTTP_PORT/.well-known/acme-challenge/none")" == 404 ]] \
  || fail 'certificate checks do not reach their folder'
arena_status() {
  site /arena/ws -o /dev/null -w '%{http_code}' --http1.1 --max-time "${2:-2}" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "Origin: $1" 2>/dev/null || true
}
[[ "$(arena_status "https://$DOMAIN")" == 101 ]] || fail 'the game does not answer'
[[ "$(arena_status https://elsewhere.test)" == 401 ]] || fail 'the game accepts other websites'
docker compose stop api >/dev/null 2>&1
[[ "$(arena_status "https://$DOMAIN" 5)" == 101 ]] || fail 'the game needs the API'
docker compose up -d --wait api >/dev/null 2>&1
# An own copy of the video settings hides the one from this version.
printf 'services: {livekit-config: {volumes: ["/tmp/old.mjs:/scripts/render-livekit-config.mjs:ro"]}}\n' > docker-compose.override.yml
problems="$(./ops.sh check 2>&1 || true)"
[[ "$problems" == *'replaces render-livekit-config.mjs with /tmp/old.mjs'* ]] || fail 'an old copy of the video settings is not noticed'
rm docker-compose.override.yml
for id in $(docker compose ps -q); do
  [[ "$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$id")" == unless-stopped ]] \
    || fail "$(docker inspect -f '{{.Name}}' "$id") would not come back after a reboot"
done
[[ "$(docker port "$NAME-first-livekit-1" 7880/tcp)" == 127.0.0.1:* ]] || fail 'the inner video port is reachable from outside'

part 'New certificate'
serial="$(openssl x509 -in docker/nginx/ssl/fullchain.pem -noout -serial)"
rm docker/nginx/ssl/*.pem
answers | ./ops.sh setup >/dev/null
echo 'COMPOSE_PROFILES=' >> .env
served() {
  openssl s_client -connect "127.0.0.1:$HTTPS_PORT" -servername "$DOMAIN" </dev/null 2>/dev/null | openssl x509 -noout -serial
}
for _ in $(seq 1 90); do [[ "$(served)" != "$serial" ]] && break; sleep 1; done
[[ "$(served)" != "$serial" ]] || fail 'nginx still uses the old certificate'

part 'New mail password'
api="$(docker compose ps -q api)"
sleep 1
printf 'new-mail-password' > docker/secrets/smtp_password
./ops.sh start >/dev/null
[[ "$(docker compose ps -q api)" != "$api" ]] || fail 'the API still uses the old mail password'
api="$(docker compose ps -q api)"
./ops.sh start >/dev/null
[[ "$(docker compose ps -q api)" == "$api" ]] || fail 'the API was replaced without a reason'

part 'Update'
# Another address must not lead to a second admin.
echo 'ADMIN_EMAIL=new-admin@botparty.test' >> .env
(cd "$WORK/source" && echo '# next version' >> docker/nginx/common/http.conf \
  && git -c user.name=test -c user.email=test@example.com commit -qam 'Next version')
# One service that is switched off by now, and one that no longer exists.
image="$(docker compose config --images redis | head -n 1)"
cat > docker-compose.override.yml <<TEXT
services:
  certbot: { image: '$image', entrypoint: [sleep, '900'], stop_grace_period: 0s }
  gone: { image: '$image', network_mode: none, entrypoint: [sleep, '900'], stop_grace_period: 0s }
TEXT
docker compose --profile letsencrypt up -d --no-deps certbot gone
rm docker-compose.override.yml
./ops.sh update
[[ -z "$(docker ps -aq --filter "name=$NAME-first-certbot" --filter "name=$NAME-first-gone")" ]] || fail 'switched-off services are still there'
[[ "$(sql "SELECT string_agg(email, ',') FROM users WHERE role = 'ADMIN' AND username <> '__platform__'")" == admin@botparty.test ]] \
  || fail 'the new address added a second admin'
[[ "$(git rev-parse HEAD)" == "$(git -C "$WORK/source" rev-parse HEAD)" ]] || fail 'the update did not get the new version'
docker compose exec -T nginx grep -q 'next version' /etc/nginx/common/http.conf || fail 'nginx uses the old files'
[[ "$(status /)" == 200 ]] || fail 'the website does not answer after the update'
./ops.sh check || fail 'check reports a problem after the update'

part 'Update test passed.'
exit 0
fi

part 'Backup'
sql "UPDATE users SET \"displayName\" = 'Before the backup' WHERE email = 'admin@botparty.test'" >/dev/null
storage 'echo picture | aws --endpoint-url http://seaweedfs:8333 s3 cp - s3://botparty-thumbnails/test/picture.txt'
./ops.sh backup "$WORK/backups"
archive="$(find "$WORK/backups" -name '*.enc')"
[[ -n "$archive" ]] || fail 'no backup file'
[[ -z "$(find "$WORK/backups" data/backups -name '.work-*')" ]] || fail 'unencrypted files were left behind'
./ops.sh restore --test "$archive"

part 'Stop'
cp docker/secrets/backup_encryption_key "$WORK/key"
before="$(cd docker/secrets && sha256sum ./* | sha256sum)"
./ops.sh stop >/dev/null 2>&1
[[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$NAME-first")" ]] || fail 'something is still running'

part 'Restore into an empty folder'
git clone -q "$WORK/source" "$WORK/second"
cd "$WORK/second"
mkdir -p docker/secrets
cp "$WORK/key" docker/secrets/backup_encryption_key
if ./ops.sh restore "$archive" </dev/null; then fail 'restore did not ask first'; fi
[[ ! -f .env ]] || fail 'restore changed something without a yes'
# The restored .env names the first installation; the empty one stands in for a new server.
docker volume ls -q --filter "label=com.docker.compose.project=$NAME-first" | xargs docker volume rm >/dev/null
./ops.sh restore --yes "$archive"
[[ "$before" == "$(cd docker/secrets && sha256sum ./* | sha256sum)" ]] || fail 'secrets are different after the restore'
[[ "$(sql "SELECT \"displayName\" FROM users WHERE email = 'admin@botparty.test'")" == 'Before the backup' ]] || fail 'the data is not the one from the backup'
[[ "$(storage 'aws --endpoint-url http://seaweedfs:8333 s3 cp s3://botparty-thumbnails/test/picture.txt -')" == picture ]] || fail 'pictures are missing'
[[ "$(sign_in)" == 20* ]] || fail 'the admin cannot sign in after the restore'

part 'Restore over a running installation with another password'
sql "UPDATE users SET \"displayName\" = 'After the backup' WHERE email = 'admin@botparty.test'" >/dev/null
sql "ALTER USER botparty PASSWORD 'something-else'" >/dev/null
./ops.sh restore --yes "$archive"
[[ "$(sql "SELECT \"displayName\" FROM users WHERE email = 'admin@botparty.test'")" == 'Before the backup' ]] || fail 'the second restore did not replace the data'

part 'Check'
./ops.sh check || fail 'check reports a problem'
./ops.sh stop >/dev/null 2>&1
[[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$NAME-first")" ]] || fail 'something is still running'

part 'Restore test passed.'
