#!/usr/bin/env bash
# Reads and writes single values in .env the way Docker Compose does,
# without ever running anything from the file.

# env_value KEY [FILE]: prints the value, or nothing.
env_value() {
  local key="$1" file="${2:-.env}" line
  [[ -f "$file" ]] || return 0
  line="$(grep -E "^(export )?${key}=" "$file" | tail -n 1 || true)"
  env_unquote "${line#*=}"
}

env_unquote() {
  local value="${1%$'\r'}"
  case "$value" in
    \'*\'*)
      value="${value#\'}"
      value="${value%\'*}"
      ;;
    \"*\"*)
      value="${value#\"}"
      value="${value%\"*}"
      value="${value//\\\"/\"}"
      value="${value//\\\$/\$}"
      value="${value//\\\\/\\}"
      ;;
    *)
      value="${value%%[[:space:]]#*}"
      value="${value%"${value##*[![:space:]]}"}"
      ;;
  esac
  printf '%s' "$value"
}

# env_quote VALUE: prints the value ready to be written after KEY=.
env_quote() {
  local value="$1"
  if [[ "$value" =~ ^[A-Za-z0-9_./:@,+-]*$ ]]; then
    printf '%s' "$value"
  elif [[ "$value" != *\'* ]]; then
    printf "'%s'" "$value"
  else
    value="${value//\\/\\\\}"
    value="${value//\"/\\\"}"
    value="${value//\$/\\\$}"
    printf '"%s"' "$value"
  fi
}

# env_set KEY VALUE [FILE]: replaces the line, or adds it at the end.
env_set() {
  local key="$1" file="${3:-.env}" new
  new="$(mktemp "${file}.XXXXXX")"
  grep -vE "^(export )?${key}=" "$file" > "$new" || true
  printf '%s=%s\n' "$key" "$(env_quote "$2")" >> "$new"
  chmod 600 "$new"
  mv "$new" "$file"
}

# Recording and OBS cameras used to run on every installation. Where they are
# running, they stay switched on. Prints the value for COMPOSE_PROFILES.
earlier_profiles() {
  local running
  running="$(docker compose --profile '*' ps --services 2>/dev/null || true)"
  local profiles=()
  grep -qx livekit-egress <<<"$running" && profiles+=(recording)
  grep -qx livekit-ingress <<<"$running" && profiles+=(obs)
  grep -qx prometheus <<<"$running" && profiles+=(monitoring)
  (IFS=,; printf '%s' "${profiles[*]:-}")
}
