#!/bin/sh
# Adds the address from docker/secrets/alertmanager_webhook_url as receiver.
# Without one, alerts are only shown in Alertmanager itself.
set -eu

CONFIG=/tmp/alertmanager.yml
cp /etc/alertmanager/alertmanager.yml "${CONFIG}"

URL="$(tr -d '\r\n' < /run/secrets/alertmanager_webhook_url)"
case "${URL}" in
  '') ;;
  http://*|https://*)
    {
      printf '    webhook_configs:\n'
      printf "      - url: '%s'\n" "$(printf '%s' "${URL}" | sed "s/'/''/g")"
      printf '        send_resolved: true\n'
    } >> "${CONFIG}"
    ;;
  *)
    echo 'The address in docker/secrets/alertmanager_webhook_url must start with http:// or https://' >&2
    exit 1
    ;;
esac

if [ "${1:-}" = "--check" ]; then
  exec /bin/amtool check-config "${CONFIG}"
fi

exec /bin/alertmanager --config.file="${CONFIG}" "$@"
