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
- **Control turns in Redis.** A turn is a lease with a deadline and an increasing number. Only the
  holder of the current number can end it, so a late timer cannot affect the next turn. Redis
  therefore runs with persistence and `noeviction`.
- **Fastify under NestJS.** Business code does not touch Fastify request or reply objects.
- **One API process.** It handles far more than a hobby site needs, and there is nothing to
  coordinate.

Credits and payments are switched off by default and described in [wallet.md](wallet.md).
