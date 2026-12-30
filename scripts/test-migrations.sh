#!/usr/bin/env bash
# All migrations on an empty and on an old database.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
name="botparty-migration-test-$$"
trap 'docker rm -fv "$name" >/dev/null 2>&1' EXIT
docker run -d --name "$name" -p 127.0.0.1::5432 -e POSTGRES_USER=botparty -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=migration_test --tmpfs /var/lib/postgresql \
  postgres:18-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15 >/dev/null
port="$(docker port "$name" 5432/tcp | sed 's/.*://')"
ready=false
for _ in $(seq 1 60); do
  docker exec "$name" pg_isready -h 127.0.0.1 -U botparty -d migration_test >/dev/null 2>&1 && { ready=true; break; }
  sleep 1
done
if [[ "$ready" == false ]]; then
  docker logs --tail 50 "$name" >&2
  echo 'PostgreSQL did not start within a minute.' >&2
  exit 1
fi
docker exec "$name" createdb -U botparty migration_test_upgrade
MIGRATION_TEST_DATABASE_URL="postgresql://botparty:test@127.0.0.1:${port}/migration_test?schema=public" \
  node scripts/verify-prisma-migrations.mjs
