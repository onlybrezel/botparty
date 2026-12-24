# Contributing

Setup, code overview and tests are described in [docs/development.md](docs/development.md).

Before you open a pull request:

- Run `./check.sh`, and `./check.sh --full` for changes to Docker, setup, migrations or live control.
- Add a test for changed behavior, especially in the queue, sign-in, moderation and robot control.
- Update `.env.example` and `docker-compose.yml` for new settings, and `docs/runbook.md` when running
  a server changes.
- Run `pnpm openapi:export` after changing the API.

Some rules for the code:

- Keep controllers thin; logic belongs in services and handlers.
- Use the types and schemas from `packages/shared` instead of copying them.
- Do nothing slow in WebSocket handlers.
