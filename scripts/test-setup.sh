#!/usr/bin/env bash
# First run, second run and move from an older .env, in throwaway folders.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/env.sh
. scripts/env.sh
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
unset BOTPARTY_SECRET_DIR COMPOSE_FILE COMPOSE_PROFILES

fail() { echo "Setup test: $*" >&2; exit 1; }
same() { [[ "$2" == "$3" ]] || fail "$1: expected '$2', got '$3'"; }
new_copy() {
  mkdir -p "$WORK/$1/docker/nginx/ssl" "$WORK/$1/docker/secrets" "$WORK/$1/scripts"
  cp setup-env.sh docker-compose.yml docker-compose.dev.yml "$WORK/$1/"
  cp scripts/env.sh "$WORK/$1/scripts/"
  cd "$WORK/$1"
}
setup() { TERM=unknown-terminal ./setup-env.sh > output.txt; }
secrets_sum() { (cd docker/secrets && sha256sum ./* | sha256sum); }

# Values survive being written and read, and nothing in them is executed.
# shellcheck disable=SC2016 # the text itself is the test
for value in plain 'two words' "O'Brien & Söhne #5" '$(touch executed) `id`' 'a"b\c$d' "it's \"\$5\" \\ here"; do
  printf 'VALUE=%s\n' "$(env_quote "$value")" > "$WORK/value.env"
  same quoting "$value" "$(env_value VALUE "$WORK/value.env")"
  same 'quoting in Compose' "$value" "$(cd "$WORK" && printf 'services: {a: {image: a, environment: {V: "${VALUE}"}}}' \
    | docker compose --env-file value.env -p t -f - config --format json | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0)).services.a.environment.V.replaceAll("$$", "$"))')"
done

ROOT="$PWD"
new_copy first
printf '%s\n' https://Robots.Example.com/ me@example.com mail.example.com:465 me@example.com 'mail pass' "Ada O'Neil" 'Street 1 #2, 12345 City' '' | setup
same domain robots.example.com "$(env_value DOMAIN)"
same port 465 "$(env_value SMTP_PORT)"
same encryption true "$(env_value SMTP_SECURE)"
same sender 'BotParty <me@example.com>' "$(env_value SMTP_FROM)"
same name "Ada O'Neil" "$(env_value LEGAL_NAME)"
same address 'Street 1 #2, 12345 City' "$(env_value LEGAL_ADDRESS)"
same profiles letsencrypt "$(env_value COMPOSE_PROFILES)"
same 'mail password' 'mail pass' "$(<docker/secrets/smtp_password)"
same 'file rights' '600 600' "$(stat -c %a .env docker/secrets/jwt_secret | xargs)"
openssl x509 -in docker/nginx/ssl/fullchain.pem -noout -checkhost robots.example.com | grep 'does match' >/dev/null || fail 'no first certificate'
(($(grep -c '=' .env) <= 13)) || fail '.env is too long'

grep -qF "0 3 * * * cd $PWD && ./ops.sh backup" output.txt || fail 'no line for nightly backups'

before="$(secrets_sum)"
echo 'CHAT_RETENTION_DAYS=7' >> .env
echo 'COMPOSE_PROJECT_NAME=mine' >> .env
sort .env | grep '=' > before.txt
printf '\n\n\n\n\n\n\n\n' | setup
same 'secrets after the second run' "$before" "$(secrets_sum)"
diff before.txt <(sort .env | grep '=') || fail 'the second run changed values'
[[ -n "$(find . -maxdepth 1 -name '.env.bak-*')" ]] || fail 'no copy of the old .env'

cd "$ROOT"
new_copy older
cp "$ROOT/scripts/fixtures/env-0.1.3" .env
printf 'old-password' > docker/secrets/db_password
printf 'old-key-with-at-least-32-characters' > docker/secrets/webhook_secret_encryption_key
# The old file keeps working as it is.
rendered="$(docker compose config --format json | node -e '
  const services = JSON.parse(require("fs").readFileSync(0)).services;
  const { APP_URL, LIVEKIT_PUBLIC_URL, LIVEKIT_API_KEY, SEED_ADMIN_EMAIL, SMTP_HOST } = services.api.environment;
  console.log([APP_URL, LIVEKIT_PUBLIC_URL, LIVEKIT_API_KEY, SEED_ADMIN_EMAIL, SMTP_HOST,
    services.web.environment.NEXT_PUBLIC_LEGAL_OPERATOR_NAME,
    services.nginx.volumes.find((v) => v.target === "/etc/nginx/nginx.conf").source.split("/").pop()].join("|"));')"
same 'older .env' 'https://old.example.org|wss://old.example.org/rtc|botparty-ab12cd34|boss@example.org|smtp.example.org|Old Operator|nginx.ssl.conf' "$rendered"
# Starting or updating corrects the addresses and leaves everything else alone.
echo 'COMPOSE_PROFILES=recording' >> .env
grep -vE '^(NEXT_PUBLIC_(API|LIVEKIT)_URL|LIVEKIT_PUBLIC_URL)=' .env > before.txt
env_correct >/dev/null
for name in LIVEKIT_PUBLIC_URL NEXT_PUBLIC_LIVEKIT_URL; do same "$name" wss://old.example.org "$(env_value "$name")"; done
same 'API address' https://old.example.org "$(env_value NEXT_PUBLIC_API_URL)"
same 'recording with its profile' true "$(env_value FEATURE_RECORDING_ENABLED)"
diff before.txt <(grep -vE '^(NEXT_PUBLIC_(API|LIVEKIT)_URL|LIVEKIT_PUBLIC_URL|FEATURE_RECORDING_ENABLED)=' .env) || fail 'other lines were changed'
[[ -z "$(env_correct)" ]] || fail 'the second correction changed something'
env_set COMPOSE_PROFILES ''
env_correct >/dev/null
same 'recording without its profile' false "$(env_value FEATURE_RECORDING_ENABLED)"
printf '\n\n\n\n\n\n\n\n\n' | setup
same 'older domain' old.example.org "$(env_value DOMAIN)"
same 'older admin' boss@example.org "$(env_value ADMIN_EMAIL)"
same 'older name' 'Old Operator' "$(env_value LEGAL_NAME)"
same 'older key name' botparty-ab12cd34 "$(env_value LIVEKIT_API_KEY)"
same 'older own value' 14 "$(env_value RECORDING_RETENTION_DAYS)"
same 'older password' old-password "$(<docker/secrets/db_password)"
same 'older webhook key' old-key-with-at-least-32-characters "$(<docker/secrets/webhook_secret_encryption_key)"
grep -q 'old-password@postgres' docker/secrets/api_database_url || fail 'database address without the old password'
grep -qE '/rtc|THUMBNAIL|REVIEW|APP_VERSION' .env && fail 'old lines are still in .env'

# Another web server provides HTTPS: setup keeps that, asks for no certificate
# and keeps what the own Compose file uses.
cd "$ROOT"
new_copy behind
sed 's/^NGINX_CONF=.*/NGINX_CONF=.\/docker\/nginx\/nginx.conf/' "$ROOT/scripts/fixtures/env-0.1.3" > .env
printf '%s\n' COMPOSE_PROFILES= HTTP_HOST_PORT=10.0.0.5:8080 'MAIL_HOST_IP=10.0.0.6' UNUSED_KEY=1 >> .env
printf 'services: {api: {extra_hosts: ["mail:${MAIL_HOST_IP}"]}}\n' > docker-compose.override.yml
printf '\n\n\n\n\n\n\n\n' | setup
same 'own web server' ./docker/nginx/nginx.conf "$(env_value NGINX_CONF)"
same 'no certificate behind it' '' "$(env_value COMPOSE_PROFILES)"
[[ ! -e docker/nginx/ssl/fullchain.pem ]] || fail 'a certificate nobody uses'
same 'fixed address' 10.0.0.5:8080 "$(env_value HTTP_HOST_PORT)"
same 'value for the own Compose file' 10.0.0.6 "$(env_value MAIL_HOST_IP)"
grep -q UNUSED_KEY .env && fail 'a setting nobody uses'
printf '\n\n\n\n\n\n\n\n' | setup
same 'own web server, again' ./docker/nginx/nginx.conf "$(env_value NGINX_CONF)"

# The secrets can be in another folder.
cd "$ROOT"
new_copy elsewhere
sed 's/^NGINX_CONF=.*/NGINX_CONF=.\/docker\/nginx\/nginx.conf/' "$ROOT/scripts/fixtures/env-0.1.3" > .env
mkdir "$WORK/own-secrets"
echo "BOTPARTY_SECRET_DIR=$WORK/own-secrets" >> .env
printf 'old-password' > "$WORK/own-secrets/db_password"
printf '\n\n\n\n\n\n\n\n' | setup
same 'folder of the secrets' "$WORK/own-secrets" "$(env_value BOTPARTY_SECRET_DIR)"
same 'password in that folder' old-password "$(<"$WORK/own-secrets/db_password")"
[[ -s "$WORK/own-secrets/jwt_secret" && ! -e docker/secrets/jwt_secret ]] || fail 'secrets in the wrong folder'

cd "$ROOT"
new_copy local
printf '\n' | setup
same 'local files' docker-compose.yml:docker-compose.dev.yml "$(env_value COMPOSE_FILE)"
# Not grep -q: it stops reading early, and Compose then fails now and then.
docker compose config --format json | grep '"APP_URL": "http://localhost:3000"' >/dev/null || fail 'local address'

echo 'Setup test passed.'
