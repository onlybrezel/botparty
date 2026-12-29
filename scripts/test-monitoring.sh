#!/usr/bin/env bash
# Rules of Prometheus, and Alertmanager with and without an address for alerts.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
prometheus='prom/prometheus:v3.13.1@sha256:3c42b892cf723fa54d2f262c37a0e1f80aa8c8ddb1da7b9b0df9455a35a7f893'
alertmanager='prom/alertmanager:v0.28.1@sha256:27c475db5fb156cab31d5c18a4251ac7ed567746a2483ff264516437a39b15ba'
webhook="$(mktemp)"
trap 'rm -f "$webhook"' EXIT
chmod 644 "$webhook"
docker run --rm --entrypoint /bin/sh -v "$PWD/docker/prometheus:/etc/prometheus:ro" -w /etc/prometheus "$prometheus" -ec '
  mkdir -p /tmp/secrets && promtool check rules alerts.yml && promtool test rules alerts.test.yml
  promtool check config --syntax-only prometheus.yml'
for address in '' 'https://alerts.example.com/botparty'; do
  printf '%s' "$address" > "$webhook"
  docker run --rm -v "$PWD/docker/alertmanager:/etc/alertmanager:ro" \
    -v "$webhook:/run/secrets/alertmanager_webhook_url:ro" \
    --entrypoint /bin/sh "$alertmanager" /etc/alertmanager/entrypoint.sh --check
done
