# BotParty

BotParty lets people drive camera-equipped robots from a web browser. The server handles accounts,
rooms, the queue, chat and moderation. The [robot client](https://github.com/onlybrezel/botparty-client)
runs on each robot and connects its camera and motors.

BotParty is a hobby project and still under development.

> [!WARNING]
> Test the emergency stop on the real robot before you open its room to others. Start with
> `hardware.type: none` until video and control work.

## Features

- Live video through LiveKit, several cameras per robot
- Buttons and keyboard control with cooldowns
- Queue with timed turns, first come or by vote
- Room chat, access rules, bans and timeouts
- Optional: session recording, OBS as a camera, credits and donations

## Run your own server

You need a 64-bit server with 2 CPU cores and 4 GB of memory, a domain, a mail account and Docker with
the Compose plugin.

```bash
git clone https://github.com/onlybrezel/botparty.git
cd botparty
./ops.sh setup
./ops.sh start
```

Setup asks eight questions and creates all passwords. Then open your domain and sign in with the
account it shows.

Firewall: 80/tcp, 443/tcp, 7881/tcp and 50000-50100/udp.

Later: `./ops.sh update`, `./ops.sh backup`, `./ops.sh check`. Everything else is in
[Running a server](docs/runbook.md).

## Try it on your computer

Same commands; leave the domain empty in setup. Then open <http://localhost:3000>.

## Connect a robot

Create a robot in the dashboard and copy its claim token. On the robot (64-bit Raspberry Pi OS or
another Debian-based system):

```bash
curl -fsSL https://github.com/onlybrezel/botparty-client/releases/latest/download/install.sh | sudo sh
```

## How it fits together

```mermaid
flowchart LR
    Browser[Browser] -->|HTTPS and WebSocket| API
    Browser -->|Video| LiveKit
    Robot[Robot client] -->|Control and status| API
    Robot -->|Video| LiveKit
    API --> PostgreSQL[(PostgreSQL)]
    API --> Redis[(Redis)]
    API --> Storage[(SeaweedFS: pictures, recordings)]
```

| | |
| --- | --- |
| `apps/api` | API (NestJS) |
| `apps/web` | Website (Next.js) |
| `packages/prisma` | Database schema and migrations |
| `packages/shared` | Message formats used by both |
| `docker`, `scripts` | Images, settings, backup and tests |

## More

- [Running a server](docs/runbook.md)
- [Development](docs/development.md)
- [Architecture decisions](docs/architecture.md)
- [How a robot signs in](docs/robot-auth.md) and the [WebSocket protocol](docs/websocket-protocol.md)
- [How long data is kept](docs/data-retention.md)
- [Credits, donations and payouts](docs/wallet.md)

Issues and pull requests are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in
[SECURITY.md](SECURITY.md).

[MIT License](LICENSE). Third-party packages and services keep their own licenses.
