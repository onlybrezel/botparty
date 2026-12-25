#!/usr/bin/env bash
# Asks a few questions and writes .env and the secret files.
# Run it again at any time: Enter keeps the current value, secrets never change.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=scripts/env.sh
. scripts/env.sh

SECRET_DIR="${BOTPARTY_SECRET_DIR:-$(env_value BOTPARTY_SECRET_DIR)}"
SECRET_DIR="${SECRET_DIR:-docker/secrets}"
SSL_DIR=docker/nginx/ssl
umask 077

die() { printf '\n%s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }

# ask VARIABLE "Question" [current value]
ask() {
  local current="${3:-}" answer
  if [[ -n "$current" ]]; then printf '%s [%s]: ' "$2" "$current"; else printf '%s: ' "$2"; fi
  IFS= read -r answer || die 'Setup stopped. Nothing was changed.'
  printf -v "$1" '%s' "${answer:-$current}"
}

ask_required() {
  while :; do
    ask "$@"
    [[ -n "${!1}" ]] && return 0
    say 'This is needed.'
  done
}

for tool in docker openssl; do
  command -v "$tool" >/dev/null || die "Please install $tool first."
done
docker compose version >/dev/null 2>&1 || die 'Please install the Docker Compose plugin first.'

# ─── Current values ─────────────────────────────────────────────

HAD_ENV=false
[[ -f .env ]] && HAD_ENV=true

old_domain="$(env_value DOMAIN)"
if [[ -z "$old_domain" ]]; then
  old_domain="$(env_value APP_URL)"
  case "$old_domain" in
    https://*) old_domain="${old_domain#https://}"; old_domain="${old_domain%%/*}" ;;
    *) old_domain='' ;;
  esac
fi
first_of() {
  local name value
  for name in "$@"; do
    value="$(env_value "$name")"
    [[ -n "$value" ]] && { printf '%s' "$value"; return 0; }
  done
  return 0
}
ADMIN_EMAIL="$(first_of ADMIN_EMAIL SEED_ADMIN_EMAIL)"
SMTP_HOST="$(env_value SMTP_HOST)"
SMTP_PORT="$(env_value SMTP_PORT)"
SMTP_SECURE="$(env_value SMTP_SECURE)"
SMTP_USER="$(env_value SMTP_USER)"
SMTP_FROM="$(env_value SMTP_FROM)"
LEGAL_NAME="$(first_of LEGAL_NAME NEXT_PUBLIC_LEGAL_OPERATOR_NAME)"
LEGAL_EMAIL="$(first_of LEGAL_EMAIL NEXT_PUBLIC_LEGAL_OPERATOR_EMAIL)"
LEGAL_ADDRESS="$(first_of LEGAL_ADDRESS NEXT_PUBLIC_LEGAL_OPERATOR_ADDRESS)"
LEGAL_COUNTRY="$(first_of LEGAL_COUNTRY NEXT_PUBLIC_LEGAL_OPERATOR_COUNTRY)"
if [[ "$LEGAL_NAME" == 'Local development' ]]; then LEGAL_NAME=''; LEGAL_EMAIL=''; LEGAL_ADDRESS=''; fi
PROFILES="$(env_value COMPOSE_PROFILES)"
if [[ "$HAD_ENV" == true ]] && ! grep -q '^COMPOSE_PROFILES=' .env; then
  PROFILES="$(earlier_profiles)"
fi

# ─── Questions ──────────────────────────────────────────────────

say 'BotParty setup'
[[ "$HAD_ENV" == true ]] && say 'Press Enter to keep a value.'
say ''

while :; do
  ask DOMAIN 'Domain, for example robots.example.com (empty: only on this computer)' "$old_domain"
  DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')"
  DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
  [[ -z "$DOMAIN" || "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z0-9-]{2,}$ ]] && break
  say 'That is not a domain name.'
done

temporary_certificate() {
  openssl x509 -in "$SSL_DIR/fullchain.pem" -noout -subject 2>/dev/null | grep 'BotParty temporary' >/dev/null
}

# Another web server provides HTTPS: no certificate here, and NGINX_CONF stays.
OWN_HTTPS=false
case "$(env_value NGINX_CONF)" in
  '' | */docker/nginx/nginx.ssl.conf) ;;
  *) [[ -n "$DOMAIN" && -n "$old_domain" ]] && OWN_HTTPS=true ;;
esac

LETSENCRYPT=false
SMTP_PASSWORD=''
if [[ -n "$DOMAIN" ]]; then
  if [[ "$OWN_HTTPS" == true ]]; then
    :
  elif [[ ",$PROFILES," == *,letsencrypt,* ]]; then
    LETSENCRYPT=true
  elif [[ -s "$SSL_DIR/fullchain.pem" ]] && ! temporary_certificate; then
    ask answer 'A certificate is already installed. Replace it with a free one that renews itself? (y/n)' n
    [[ "$answer" == [yY]* ]] && LETSENCRYPT=true
  else
    LETSENCRYPT=true
  fi

  ask_required ADMIN_EMAIL 'Your email address (admin account)' "$ADMIN_EMAIL"
  while [[ "$ADMIN_EMAIL" != *?@?*.?* ]]; do
    say 'That is not an email address.'
    ask_required ADMIN_EMAIL 'Your email address (admin account)'
  done
  while :; do
    ask_required SMTP_SERVER 'Mail server, for example smtp.example.com:587' "${SMTP_HOST:+$SMTP_HOST:${SMTP_PORT:-587}}"
    if [[ "$SMTP_SERVER" == *:* ]]; then new_port="${SMTP_SERVER##*:}"; else new_port=587; fi
    [[ "$new_port" =~ ^[0-9]{1,5}$ ]] && break
    say 'Please enter it as name:port.'
  done
  # Port 465 is encrypted from the start, the others switch to encryption.
  if [[ "$new_port" != "${SMTP_PORT:-}" ]]; then
    [[ "$new_port" == 465 ]] && SMTP_SECURE=true || SMTP_SECURE=false
  fi
  SMTP_HOST="${SMTP_SERVER%:*}"
  SMTP_PORT="$new_port"
  ask SMTP_USER 'Mail user name' "$SMTP_USER"
  if [[ -n "$SMTP_USER" ]]; then
    if [[ -s "$SECRET_DIR/smtp_password" ]]; then
      printf 'Mail password (Enter keeps the current one): '
    else
      printf 'Mail password: '
    fi
    if [[ -t 0 ]]; then
      IFS= read -rs SMTP_PASSWORD || die 'Setup stopped. Nothing was changed.'
      say ''
    else
      IFS= read -r SMTP_PASSWORD || die 'Setup stopped. Nothing was changed.'
    fi
  fi
  if [[ -z "$SMTP_FROM" || "$SMTP_FROM" == "BotParty <no-reply@${old_domain}>" ]]; then
    # Most mail servers only send for the address you sign in with.
    if [[ "$SMTP_USER" == *?@?*.?* && -z "$SMTP_FROM" ]]; then
      SMTP_FROM="BotParty <${SMTP_USER}>"
    else
      SMTP_FROM="BotParty <no-reply@${DOMAIN}>"
    fi
  fi

  say ''
  say 'For the legal notice on the website:'
  ask_required LEGAL_NAME 'Your name' "$LEGAL_NAME"
  ask_required LEGAL_ADDRESS 'Postal address' "$LEGAL_ADDRESS"
  ask LEGAL_COUNTRY 'Country' "${LEGAL_COUNTRY:-Germany}"
  LEGAL_EMAIL="${LEGAL_EMAIL:-$ADMIN_EMAIL}"
else
  ADMIN_EMAIL="${ADMIN_EMAIL:-admin@botparty.test}"
fi

# ─── Secrets: only missing ones are created ─────────────────────

project_volume_exists() {
  local name
  name="$(docker compose config --format json 2>/dev/null | grep -oE '"name": "[^"]*postgres18_data"' | head -n 1 | cut -d'"' -f4 || true)"
  [[ -n "$name" ]] && docker volume inspect "$name" >/dev/null 2>&1
}

mkdir -p "$SECRET_DIR" "$SSL_DIR"
chmod 700 "$SECRET_DIR"
chmod 755 "$SSL_DIR"
if [[ ! -s "$SECRET_DIR/db_password" && ! -s "$SECRET_DIR/api_database_url" ]] && project_volume_exists; then
  die "The database already exists, but its password is missing in $SECRET_DIR.
Bring the files back from a backup with: ./ops.sh restore <file>"
fi

random() { openssl rand -hex 32; }
write_secret() {
  printf '%s' "$2" > "$SECRET_DIR/$1"
  chmod 600 "$SECRET_DIR/$1"
}
keep_or_create() {
  [[ -s "$SECRET_DIR/$1" ]] || write_secret "$1" "$2"
}
keep_or_empty() {
  [[ -e "$SECRET_DIR/$1" ]] || write_secret "$1" ''
}

if [[ ! -s "$SECRET_DIR/db_password" && -s "$SECRET_DIR/api_database_url" ]]; then
  write_secret db_password "$(sed -E 's#^[a-z]+://[^:]+:([^@]+)@.*#\1#' "$SECRET_DIR/api_database_url")"
fi
keep_or_create db_password "$(random)"
keep_or_create api_database_url "postgresql://botparty:$(<"$SECRET_DIR/db_password")@postgres:5432/botparty?schema=public&connection_limit=10&pool_timeout=5&connect_timeout=5"
old_storage_key="$(env_value OBJECT_STORAGE_SECRET_ACCESS_KEY)"
keep_or_create object_storage_secret_access_key "${old_storage_key:-$(random)}"
for name in redis_password jwt_secret jwt_refresh_secret robot_jwt_secret webhook_secret_encryption_key \
  payout_destination_encryption_key livekit_api_secret metrics_password backup_encryption_key; do
  keep_or_create "$name" "$(random)"
done
for name in smtp_password alertmanager_webhook_url seed_demo_user_password; do keep_or_empty "$name"; done
[[ -n "$SMTP_PASSWORD" ]] && write_secret smtp_password "$SMTP_PASSWORD"
NEW_ADMIN_PASSWORD=''
if [[ ! -s "$SECRET_DIR/seed_admin_password" ]]; then
  NEW_ADMIN_PASSWORD="$(openssl rand -hex 10)"
  write_secret seed_admin_password "$NEW_ADMIN_PASSWORD"
fi
# Prometheus and Alertmanager run as ordinary users and read these two.
chmod 640 "$SECRET_DIR/metrics_password" "$SECRET_DIR/alertmanager_webhook_url"

# ─── Certificate ────────────────────────────────────────────────

if [[ -n "$DOMAIN" && "$OWN_HTTPS" == false ]]; then
  if [[ ! -s "$SSL_DIR/fullchain.pem" || ! -s "$SSL_DIR/privkey.pem" ]]; then
    # nginx needs a certificate to start. Let's Encrypt replaces this one.
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/O=BotParty temporary/CN=${DOMAIN}" \
      -addext "subjectAltName=DNS:${DOMAIN}" \
      -keyout "$SSL_DIR/privkey.pem" -out "$SSL_DIR/fullchain.pem" 2>/dev/null
  fi
  if ! chgrp "$(id -g)" "$SSL_DIR"/*.pem 2>/dev/null || ! chmod 640 "$SSL_DIR"/*.pem 2>/dev/null; then
    die "The files in $SSL_DIR belong to another user. Run: sudo chown $(id -u):$(id -g) $SSL_DIR/*.pem"
  fi
fi

# ─── .env ───────────────────────────────────────────────────────

PROFILES="$(printf '%s' "$PROFILES" | tr ',' '\n' | grep -vx letsencrypt | paste -sd, - || true)"
[[ "$LETSENCRYPT" == true ]] && PROFILES="letsencrypt${PROFILES:+,$PROFILES}"

COPY=''
if [[ "$HAD_ENV" == true ]]; then
  COPY=".env.bak-$(date +%Y%m%d-%H%M%S)"
  cp -p .env "$COPY"
  chmod 600 "$COPY"
fi

# Settings written above, or worked out from DOMAIN.
managed=' DOMAIN ADMIN_EMAIL SEED_ADMIN_EMAIL SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_FROM
 LEGAL_NAME LEGAL_EMAIL LEGAL_ADDRESS LEGAL_COUNTRY COMPOSE_PROFILES FEATURE_RECORDING_ENABLED COMPOSE_FILE BOTPARTY_SECRET_GID APP_VERSION
 NEXT_PUBLIC_LEGAL_OPERATOR_NAME NEXT_PUBLIC_LEGAL_OPERATOR_EMAIL NEXT_PUBLIC_LEGAL_OPERATOR_ADDRESS
 NEXT_PUBLIC_LEGAL_OPERATOR_COUNTRY '
managed=" ${managed//$'\n'/ } "

# Is this the value BotParty uses anyway?
is_default() {
  local key="$1" value="$2" default
  case "$key=$value" in
    "APP_URL=https://$old_domain" | "APP_URL=http://localhost:3000") return 0 ;;
    "CORS_ORIGIN=https://$old_domain" | "CORS_ORIGIN=http://localhost:3000") return 0 ;;
    "NEXT_PUBLIC_API_URL=https://$old_domain" | "NEXT_PUBLIC_API_URL=https://$old_domain/api" | "NEXT_PUBLIC_API_URL=http://localhost:4000") return 0 ;;
    "NEXT_PUBLIC_WS_URL=wss://$old_domain" | "NEXT_PUBLIC_WS_URL=ws://localhost:4000") return 0 ;;
    "LIVEKIT_PUBLIC_URL=wss://$old_domain" | "LIVEKIT_PUBLIC_URL=wss://$old_domain/rtc") return 0 ;;
    "LIVEKIT_PUBLIC_URL=ws://localhost:7880") return 0 ;;
    "LIVEKIT_WHIP_BASE_URL=https://$old_domain/whip" | "LIVEKIT_WHIP_BASE_URL=http://localhost:3000/whip") return 0 ;;
    NGINX_CONF=*) [[ "$OWN_HTTPS" == false ]]; return ;;
    PUBLIC_DEPLOYMENT=*) return 0 ;;
    "NEXT_PUBLIC_LEGAL_GOVERNING_LAW=$(first_of NEXT_PUBLIC_LEGAL_OPERATOR_COUNTRY LEGAL_COUNTRY)") return 0 ;;
  esac
  default="$(grep -ohE "\\\$\\{${key}:-[^}\$]*\\}" docker-compose.yml docker-compose.dev.yml | head -n 1 || true)"
  default="${default#*:-}"
  [[ "$value" == "${default%\}}" ]]
}

kept=''
if [[ "$HAD_ENV" == true ]]; then
  files=(docker-compose.yml docker-compose.dev.yml)
  [[ -f docker-compose.override.yml ]] && files+=(docker-compose.override.yml)
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^(export )?([A-Za-z_][A-Za-z0-9_]*)= ]] || continue
    key="${BASH_REMATCH[2]}"
    [[ "$managed" == *" $key "* ]] && continue
    case "$key" in
      COMPOSE_* | BACKUP_RETENTION_DAYS) ;;
      *) grep -qE "\\\$(\\{${key}[^A-Za-z0-9_]|${key}([^A-Za-z0-9_]|\$))" "${files[@]}" || continue ;;
    esac
    is_default "$key" "$(env_unquote "${line#*=}")" && continue
    kept+="$line"$'\n'
  done < .env
fi

put() { printf '%s=%s\n' "$1" "$(env_quote "$2")"; }
new_env="$(mktemp .env.XXXXXX)"
trap 'rm -f "$new_env"' EXIT
{
  say '# Written by ./ops.sh setup. More settings: .env.example'
  [[ -n "$DOMAIN" ]] && put DOMAIN "$DOMAIN"
  put ADMIN_EMAIL "$ADMIN_EMAIL"
  for name in SMTP_HOST SMTP_PORT SMTP_USER SMTP_FROM LEGAL_NAME LEGAL_EMAIL LEGAL_ADDRESS LEGAL_COUNTRY; do
    [[ -n "$DOMAIN" || -n "$SMTP_HOST" && "$name" == SMTP_* || -n "$LEGAL_NAME" && "$name" == LEGAL_* ]] \
      && put "$name" "${!name}"
  done
  [[ "$SMTP_SECURE" == true ]] && put SMTP_SECURE true
  [[ -n "$DOMAIN" ]] || put COMPOSE_FILE docker-compose.yml:docker-compose.dev.yml
  put COMPOSE_PROFILES "$PROFILES"
  [[ ",$PROFILES," != *,recording,* ]] || put FEATURE_RECORDING_ENABLED true
  [[ "$(id -g)" == 1000 ]] || put BOTPARTY_SECRET_GID "$(id -g)"
  if [[ -n "$kept" ]]; then
    say ''
    say '# Your own settings'
    printf '%s' "$kept"
  fi
} > "$new_env"
chmod 600 "$new_env"
mv "$new_env" .env
env_correct >/dev/null

# ─── Done ───────────────────────────────────────────────────────

say ''
say 'Setup is done.'
if [[ -n "$COPY" ]]; then
  say "The old settings are saved in $COPY. Settings that no longer do anything were left out."
fi
if [[ -n "$NEW_ADMIN_PASSWORD" ]]; then
  say ''
  say "Admin account: $ADMIN_EMAIL"
  say "Password:      $NEW_ADMIN_PASSWORD"
  say "Also saved in $SECRET_DIR/seed_admin_password. Change it after the first sign-in."
fi
say ''
if [[ "$OWN_HTTPS" == true ]]; then
  say "Your web server passes https://$DOMAIN on to BotParty. Open these ports for video:"
  say '  7881/tcp, 50000/udp'
  say ''
elif [[ -n "$DOMAIN" ]]; then
  say "Point $DOMAIN to this server and open these ports:"
  say '  80/tcp, 443/tcp, 7881/tcp, 50000/udp'
  say ''
fi
say 'Start with: ./ops.sh start'
if [[ -n "$DOMAIN" ]]; then
  say "Then open:  https://$DOMAIN"
  mkdir -p data
  say ''
  say 'For a backup every night at 3, run crontab -e and add this line:'
  say "  0 3 * * * cd $(printf %q "$PWD") && ./ops.sh backup >> data/backup.log 2>&1"
else
  say 'Then open:  http://localhost:3000'
fi
