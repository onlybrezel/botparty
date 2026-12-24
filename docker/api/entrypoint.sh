#!/bin/sh
# Reads the secret files as root, then runs the API as an ordinary user.
# Database changes are made by the migrate service.
set -eu

# shellcheck source=docker/api/load-file-secrets.sh
. /load-file-secrets.sh

exec su-exec botparty:botparty node apps/api/dist/main.js
