# Development

## Start

Install Docker with the Compose plugin, Node 24.15+ (24.x) or 26+ and pnpm 11.29.1.

```bash
pnpm install
./ops.sh setup    # leave the domain empty
./ops.sh start
```

| | |
| --- | --- |
| Website | <http://localhost:3000> |
| API | <http://localhost:4000> |
| API description | <http://localhost:4000/api-docs> |
| Video server | `ws://localhost:7880` |
| Robot football | <http://localhost:3000/arena>, game server on port 4177 |

The admin account is `admin@botparty.test`, its password is in `docker/secrets/seed_admin_password`.
Changes in `apps/` and `packages/` are picked up while everything runs. Mail is off until `SMTP_HOST`
is set. `SEED_DEMO_DATA=true` in `.env` adds example robots.

## Repository map

| Path                                         | Responsibility                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `apps/api/src/bootstrap`                     | Nest module composition and global guards/interceptors                          |
| `apps/api/src/auth`                          | JWT/refresh sessions, password and verification workflows, role guards          |
| `apps/api/src/robots`                        | Robot ownership, ACLs, metadata, device credentials, cameras, files, webhooks   |
| `apps/api/src/gateway`                       | WebSocket protocol, room/turn/control handlers, Redis fan-out and leases        |
| `apps/api/src/queue`                         | Durable queue ordering and admission rules                                      |
| `apps/api/src/livekit`                       | Media tokens, ingress/egress integration, robot media runtime endpoints         |
| `apps/api/src/wallet`, `billing`, `earnings` | Ledger, payments, donations, payouts, idempotency                               |
| `apps/api/src/moderation`                    | Staff actions, audit records, runtime diagnostics and recording access          |
| `apps/api/src/room`                          | Actions of owners and staff in a robot's room without joining it                |
| `apps/api/src/site`                          | Settings of the whole site                                                      |
| `apps/api/src/health`                        | Health HTTP boundary, dependency checks, public stats and Prometheus metrics    |
| `apps/web/src/app`                           | Next.js App Router pages and route boundaries                                   |
| `apps/web/src/components`                    | Product views; dashboard and robot-room workflows live in named feature folders |
| `apps/web/src/lib/api`                       | The only browser HTTP client path, including cookies, CSRF and error mapping    |
| `apps/arena`                                 | Game server of the robot football at `/arena`: physics, bots, matches           |
| `packages/shared`                            | Runtime schemas, protocol constants and cross-application contract types        |
| `packages/prisma`                            | PostgreSQL schema, migrations, generated client and seed                        |
| `docker-compose*.yml`, `docker/`             | Services, images, nginx                                                         |
| `scripts/`                                   | Backup, restore, migration and test scripts                                     |

## Finding a business rule

HTTP input is validated in a controller with a shared Zod schema or a focused DTO. Authentication
and global roles are guards. Resource visibility and owner isolation are checked in the relevant
service and normally return 404 for a resource the caller must not be able to enumerate. Database
transactions, locks and idempotency stay beside the business mutation that requires them.

Realtime events enter `BotGateway`, are parsed against shared schemas, and are delegated to the
handlers in `apps/api/src/gateway`. PostgreSQL is authoritative for durable queue/session data;
The API runs as one process. Connections, rooms and the current turn are kept in its memory; Redis
holds what must survive a restart, such as an active emergency stop, and carries events from
services to the gateway. Services that need to know who is driving use `LiveRobots`.

The wallet is a PostgreSQL ledger. Billing and payout services may call it, but must not update
balances directly. Object-store writes use compensating deletion/outbox handling so a database
failure does not silently orphan private files.

## API and types

The frontend imports `api` or `createApiClient` from `apps/web/src/lib/api.ts` and domain modules
under `apps/web/src/lib/api/`. Do not introduce another HTTP client. Shared protocol schemas belong
in `packages/shared`; database-only types remain in Prisma and view-only types remain with their
feature.

After controller changes, refresh the API description:

```bash
pnpm openapi:export
```

## Database changes

Create migration SQL locally, review it, and commit it with the schema change:

```bash
pnpm --filter @botparty/prisma exec prisma migrate dev --create-only
```

`./check.sh --full` runs all migrations on an empty and on an old database.

Do not remove a column in the same release that stops using it, so that `./ops.sh update` can go
back to the previous version.

New settings that the API reads must be passed on in `docker-compose.yml` and listed in
`.env.example`. `scripts/check-env-parity.mjs` fails otherwise.

## Checks

```bash
./check.sh          # lint, types, unit tests, scripts; under a minute
./check.sh --full   # before a merge or release
```

Every pull request runs the full check on GitHub (`.github/workflows/check.yml`), a draft only the
short one. Merge when it is green. Changes to Markdown files alone run nothing, and neither does `main`.

The full check adds migrations, the production images, page sizes, browser tests, an installation
from setup to restore, the development stack, and the robot client against a real server. For the
last one it needs a checkout of [botparty-client](https://github.com/onlybrezel/botparty-client)
next to this one, or its path in `BOTPARTY_CLIENT_DIR`. Every part has its own containers and ports
and removes them at the end.

A part that passed before with the same files is not run again and is listed as "unchanged". Which
files count is in `turbo.json`; add a file there when a test starts to depend on it.
`TURBO_FORCE=true ./check.sh --full` runs everything; do that before a release.

The last line names the commit that was checked. Merge exactly that one.

The part "packages" fails on known security holes of level high or critical. Raise the version, for
packages of packages under `overrides` in `pnpm-workspace.yaml`. If there is no fixed version yet and
the hole does not affect BotParty, list it there under `auditConfig.ignoreGhsas` with the reason.

One part alone:

```bash
pnpm --filter @botparty/api test
pnpm --filter @botparty/web test
pnpm test:setup                               # also migrations, monitoring, restore, development
./scripts/test-operations.sh update
./scripts/test-client-server.sh
pnpm test:e2e --project=firefox keyboard      # builds the images first
pnpm test:e2e --project=visual-chromium --update-snapshots
```

What belongs where:

- Logic, wrong input and error messages: unit tests.
- Whole ways through the site: `apps/web/tests/e2e`, in Chromium. Only what depends on the browser
  also runs in Firefox and WebKit; the list is in `apps/web/playwright.config.ts`.
- Nothing with faked answers in the browser tests; a unit test does that in milliseconds.

Add a test for every bug you fix, with the real message or request that caused it.

## Dependencies

- The Playwright image in `scripts/test-e2e-docker.sh` must match `@playwright/test`.
- LiveKit server, ingress and egress belong together. After an upgrade, run
  `./scripts/test-client-server.sh`.
- Before TypeScript 7 or `@fastify/static` 11, check what `ts-jest` and
  `@nestjs/platform-fastify` accept.

## Release

1. Move the entries under "Unreleased" in `CHANGELOG.md` to the new version.
2. Set the version in `package.json`.
3. Run `./check.sh --full`.
4. Tag the commit on `main`.
