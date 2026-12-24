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

# Corrects what older versions wrote into .env. A copy is made before the first
# change. Prints what was changed.
env_correct() {
  local name value plain recording current copy copied=false
  change() {
    if [[ "$copied" == false ]]; then
      copy=".env.bak-$(date +%Y%m%d-%H%M%S)"
      [[ -e "$copy" ]] || cp -p .env "$copy"
      copied=true
    fi
    env_set "$1" "$2"
    printf '%s is now %s\n' "$1" "$2"
  }
  # These addresses have no path: the web app and LiveKit add it.
  for name in NEXT_PUBLIC_API_URL NEXT_PUBLIC_WS_URL NEXT_PUBLIC_LIVEKIT_URL LIVEKIT_PUBLIC_URL; do
    value="$(env_value "$name")"
    [[ "$value" =~ ^([a-z]+://[^/?#]+) ]] || continue
    plain="${BASH_REMATCH[1]}"
    [[ "$value" == "$plain" ]] || change "$name" "$plain"
  done
  # The website offers recording only where the recorder runs.
  recording=false
  [[ ",$(env_value COMPOSE_PROFILES)," == *,recording,* ]] && recording=true
  current="$(env_value FEATURE_RECORDING_ENABLED)"
  [[ "${current:-false}" == "$recording" ]] || change FEATURE_RECORDING_ENABLED "$recording"
}

# OBS cameras used to work on every installation. Where the service is running,
# it stays switched on. Recording is off until it is chosen.
# Prints the value for COMPOSE_PROFILES.
earlier_profiles() {
  local running
  running="$(docker compose --profile '*' ps --services 2>/dev/null || true)"
  local profiles=()
  grep -qx livekit-ingress <<<"$running" && profiles+=(obs)
  grep -qx prometheus <<<"$running" && profiles+=(monitoring)
  (IFS=,; printf '%s' "${profiles[*]:-}")
}
