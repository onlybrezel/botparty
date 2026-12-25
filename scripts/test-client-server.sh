#!/usr/bin/env bash
# The robot client against a real server: drive, stop, emergency stop, video.
# Needs a checkout of botparty-client next to this one or in BOTPARTY_CLIENT_DIR.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Also from a git worktree, which can be anywhere.
MAIN="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo "$PWD/.git")")"
CLIENT="${BOTPARTY_CLIENT_DIR:-$MAIN/../botparty-client}"
if [[ ! -d "$CLIENT/botparty_robot" ]]; then
  echo 'Skipped: no checkout of botparty-client found. Set BOTPARTY_CLIENT_DIR to its folder.'
  exit 0
fi
CLIENT="$(realpath "$CLIENT")"

export CLIENT_IMAGE="botparty-client-test:$$"
trap 'docker image rm "$CLIENT_IMAGE" >/dev/null 2>&1 || true' EXIT
docker build --quiet --tag "$CLIENT_IMAGE" --file scripts/client-server-test.Dockerfile "$CLIENT" >/dev/null
CLIENT_DIR="$CLIENT" ./scripts/test-e2e-docker.sh --client
