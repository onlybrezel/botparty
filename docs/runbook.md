# Running a server

## What you need

| | Watch and drive | With recording |
| --- | --- | --- |
| CPU | 2 cores, 64-bit x86 or ARM | 4 cores |
| Memory | 4 GB | 8 GB |
| Free disk space | 20 GB | 40 GB, more for long recordings |

Also a domain, a mail account that can send (SMTP), Git and Docker Engine with the Compose plugin.
Video is passed on, not converted: every viewer needs the bandwidth of the robot's stream, about
2 Mbit/s for 720p.

Open these ports in the firewall:

| Port | For |
| --- | --- |
| 80/tcp, 443/tcp | Website, control, certificate |
| 7881/tcp, 50000-50100/udp | Video |
| 7882/tcp, 7885/udp | Only for OBS cameras |

## First start

```bash
git clone https://github.com/onlybrezel/botparty.git
cd botparty
./ops.sh setup
./ops.sh start
```

Setup shows the admin password once. It is also in `docker/secrets/seed_admin_password`.

The certificate comes from Let's Encrypt as soon as the domain points to the server. Until then the
browser shows a warning. Progress: `docker compose logs certbot`.

BotParty starts again by itself after a reboot.

## Commands

| Command | What it does |
| --- | --- |
| `./ops.sh setup` | Change settings. Enter keeps a value, passwords and keys never change. |
| `./ops.sh start` | Build and start, also after editing `.env` |
| `./ops.sh stop` | Stop everything, data is kept |
| `./ops.sh update` | Get the new version, back up, build, restart |
| `./ops.sh backup [folder]` | Save an encrypted backup |
| `./ops.sh restore <file>` | Replace all data with a backup |
| `./ops.sh check` | Look for problems |

Logs: `docker compose logs --tail 100 api` (or `web`, `nginx`, `livekit`, `postgres`).

## Optional parts

List them in `.env` and run `./ops.sh start`, for example `COMPOSE_PROFILES=letsencrypt,recording`.

- `letsencrypt`: certificate that renews itself
- `recording`: record robot sessions
- `obs`: use OBS as a camera
- `monitoring`: Prometheus with alerts. Put the address that should receive them into
  `docker/secrets/alertmanager_webhook_url`. Prometheus answers on the server at
  `docker compose exec prometheus wget -qO- http://localhost:9090/api/v1/alerts`.

`.env.example` lists all other settings.

## Update

`./ops.sh update` saves a backup first. If the new version does not start, the previous one is
started again.

Coming from 0.1.3 or older, run this once:

```bash
git pull
./ops.sh update
```

The old `.env` keeps working. `./ops.sh setup` shortens it and saves a copy. Recording and OBS stay
on until you remove them from `COMPOSE_PROFILES`. If you had changed `docker/nginx/nginx.ssl.conf`
yourself, move it away before `git pull`. Log volumes of the removed Loki service can be deleted with
`docker volume rm`.

An installation that still runs PostgreSQL 16 needs `./scripts/upgrade-postgres-16-to-18.sh` after
`git pull` and before the update. It copies the database into a new volume, compares the row counts
and leaves the old volume untouched.

## Backup and restore

A backup contains the database, pictures, recordings, `.env` and all secrets, encrypted with
`docker/secrets/backup_encryption_key`.

**Keep a copy of that key somewhere else, for example in a password manager.** Without it nobody can
open the backups. Copy the backups to another computer too.

Every night at 3:

```cron
0 3 * * * cd /srv/botparty && ./ops.sh backup >> data/backup.log 2>&1
```

Backups older than 30 days are deleted (`BACKUP_RETENTION_DAYS`).

On a new server:

```bash
git clone https://github.com/onlybrezel/botparty.git
cd botparty
mkdir -p docker/secrets
# copy the key to docker/secrets/backup_encryption_key
./ops.sh restore /path/to/botparty-release-....tar.gz.enc
```

`./ops.sh restore --test <file>` only checks whether a backup can be opened and loaded.

## Other setups

**Own certificate.** Put `fullchain.pem` and `privkey.pem` into `docker/nginx/ssl` and remove
`letsencrypt` from `COMPOSE_PROFILES`. nginx notices new files within a minute.

**Behind another web server.** It provides HTTPS and passes everything, including WebSockets, to
BotParty. Set in `.env`:

```bash
NGINX_CONF=./docker/nginx/nginx.conf
HTTP_HOST_PORT=8080
```

**Home network.** Set `LIVEKIT_NODE_IP` to the address of the server, otherwise it announces the
public address for video.

## When something is wrong

Start with `./ops.sh check`.

| Problem | What to do |
| --- | --- |
| No video, everything else works | Open the video ports. Behind a router or in a home network set `LIVEKIT_NODE_IP`. |
| No mails | `docker compose logs api \| grep -i mail`, then correct it with `./ops.sh setup` |
| Certificate warning | `docker compose logs certbot`. The domain must point here and port 80 must be open. |
| Disk full | `docker system df`, then `docker image prune`. Move old files out of `data/backups`. Never delete volumes. |
| Database or Redis does not start | Read its log. Do not delete its volume. If the data is damaged, restore a backup. |
| A robot must stop now | Emergency stop in the room, or `docker compose stop api`: the robot stops when the connection is gone. |
