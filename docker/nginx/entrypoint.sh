#!/bin/sh
# Starts nginx and reloads it when the certificate file changes.
set -eu

certificate=/etc/nginx/ssl/fullchain.pem

watch_certificate() {
  last="$(cksum "$certificate" 2>/dev/null || true)"
  while sleep "${CERTIFICATE_CHECK_SECONDS:-60}"; do
    current="$(cksum "$certificate" 2>/dev/null || true)"
    if [ -n "$current" ] && [ "$current" != "$last" ] && nginx -t -q && nginx -s reload; then
      last="$current"
      echo 'Certificate changed, nginx reloaded.'
    fi
  done
}

watch_certificate &
exec nginx -g 'daemon off;'
