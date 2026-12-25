# Architecture decisions

- **Plain WebSocket.** Browser, API and robot client exchange JSON over one standard WebSocket
  (`@nestjs/platform-ws`). Event names and schemas live in `packages/shared`. Reconnect, keepalive
  and validation are our own code. Video never passes through it; that is LiveKit's job.
- **Next.js App Router.** Pages are server components, interactive parts are client components.
  Business logic stays in the API.
- **Prisma with reviewed SQL migrations.** Parameterized raw SQL only where Prisma cannot express
  something, such as row locks. The `migrate` container runs migrations once; the API never does.
- **Chat history in PostgreSQL.** Accepted messages are stored with their `clientMessageId` and sent
  again when someone enters a room. Robot data used by live events is cached for 30 seconds and
  dropped when the robot changes.
- **Fastify under NestJS.** Business code does not touch Fastify request or reply objects.
- **One API process.** It handles far more than a hobby site needs. Connections, rooms and the
  current turn are kept in its memory. Redis holds what must survive a restart, such as an active
  emergency stop, and therefore runs with persistence and `noeviction`.

- **The game runs on its own.** `apps/arena` calculates the robot football, browsers only draw it. It
  has its own container and network, keeps no data and cannot reach the API, the database or a robot.
  Signed-in players bring a ticket. nginx has it checked by the API and passes only the name on.
  If it stops, only `/arena` is affected. Matches end when it is restarted. A change to the binary
  format in `packages/shared/src/arena.ts` needs a new `ARENA_VERSION`, open pages then reload once.

Credits and payments are switched off by default and described in [wallet.md](wallet.md).
