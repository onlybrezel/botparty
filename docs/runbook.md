# Running a server

## What you need

| | Watch and drive | With recording |
| --- | --- | --- |
| CPU | 2 cores, 64-bit x86 or ARM | 4 cores |
| Memory | 4 GB | 8 GB |
| Free disk space | 20 GB | 40 GB, more for long recordings |

Also a domain, a mail account that can send (SMTP), Git and Docker Engine 28.1 or newer
with the Compose plugin.
Video is passed on, not converted: every viewer needs the bandwidth of the robot's stream, about
2 Mbit/s for 720p.

Open these ports in the firewall:

| Port | For |
| --- | --- |
| 80/tcp, 443/tcp | Website, control, certificate |
| 7881/tcp, 50000/udp | Video |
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
- `recording`: record robot sessions. The buttons for it appear on the website after the start.
- `obs`: use OBS as a camera
- `monitoring`: Prometheus with alerts. Put the address that should receive them into
  `docker/secrets/alertmanager_webhook_url`. Prometheus answers on the server at
  `docker compose exec prometheus wget -qO- http://localhost:9090/api/v1/alerts`.

`.env.example` lists all other settings.

## Site settings

Admins change these on the website, and they apply at once: new accounts, chat for guests, blocked
words and the notice for all visitors. They are stored in the database table `site_settings` and are
part of every backup.

## Update

`./ops.sh update` saves a backup first. If the new version does not start, the previous one is
started again.

### From 0.1.3 or older

The website is away for about a minute while the containers are exchanged, not while they are built.

1. Check that `docker version` shows Engine 28.1 or newer.
2. Save what you need to go back:

   ```bash
   umask 077
   cp -p .env ../env.before
   cp -p docker-compose.override.yml ../override.before   # if you have one
   docker compose exec -T postgres pg_dump -U botparty -d botparty -Fc > ../before.dump
   ```

3. In `docker-compose.override.yml`, remove `restart`, CPU limits, the `media0` network settings, the
   profile for `livekit-egress`, a `mailpit` you no longer use and an own `render-livekit-config.mjs`.
   All of that is built in now, and the update refuses an own `render-livekit-config.mjs`. Keep
   additions such as `extra_hosts`.
4. In `.env`:
   - Remove `NGINX_CONF` if it names a file of your own. If another web server provides HTTPS, set
     `NGINX_CONF=./docker/nginx/nginx.conf` instead.
   - Without OBS cameras, add the line `COMPOSE_PROFILES=`. Otherwise OBS stays on.
   - A `LIVEKIT_..._HOST_PORT` may only be a number, without an address.
5. Run `git pull` first, the old `ops.sh` cannot do this update:

   ```bash
   git pull
   ./ops.sh update
   ./ops.sh check
   ```

6. In the firewall, open 50000/udp and close 50001-50100/udp.
7. When everything works, run `./ops.sh setup` and `./ops.sh start`. Setup shortens `.env` and keeps
   your values. The start interrupts the website for about 20 seconds.
8. Remove a systemd unit that runs `docker compose up` at boot. Docker starts BotParty by itself.

What the update does by itself:

- **Addresses** in `.env` lose their path: `NEXT_PUBLIC_API_URL=https://DOMAIN` and
  `LIVEKIT_PUBLIC_URL=wss://DOMAIN`. The old file is kept as `.env.bak-...`.
- **LiveKit** goes from 1.8 to 1.14.1, OBS (ingress) to 1.6.0. All video uses one UDP port.
  Rooms are interrupted for about a minute; robots and browsers reconnect.
- **Recording is off.** The old `livekit-egress` container is stopped and removed. Existing
  recordings stay. To record again, add `recording` to `COMPOSE_PROFILES` and run `./ops.sh start`.
- **OBS cameras** stay on where they were running and `COMPOSE_PROFILES` is not set. To switch them
  off later, remove `obs` from `COMPOSE_PROFILES` and run `./ops.sh start`.
- **One API process.** `API_WORKERS`, `*_CPU_LIMIT` and `*_MEMORY_LIMIT` no longer do anything.

These lines in `.env` have no effect any more, setup removes them: `LIVEKIT_UDP_HOST_PORT_RANGE`
(now `LIVEKIT_UDP_HOST_PORT`, one port), `NEXT_PUBLIC_LIVEKIT_URL` (now `LIVEKIT_PUBLIC_URL`),
`IMAGE_REGISTRY`, `IMAGE_NAMESPACE`, `THUMBNAIL_*`, `LIVEKIT_RECORDINGS_*`, `*_REVIEW_REFERENCE`,
`FEATURE_SUBSCRIPTIONS_ENABLED`, `SUBSCRIPTION_*`, `ROBOT_STREAM_KEY_MAX_AGE_DAYS`, `CADVISOR_URL`.

The volume of the removed Loki service can be deleted with `docker volume rm`.

To go back to the old version (everything since the dump is lost):

```bash
./ops.sh stop
git reset --hard 823b1f1   # the version you had
cp -p ../env.before .env
cp -p ../override.before docker-compose.override.yml
docker compose up -d --wait postgres
docker compose exec -T postgres psql -U botparty -d postgres \
  -c 'DROP DATABASE botparty WITH (FORCE)' -c 'CREATE DATABASE botparty'
docker compose exec -T postgres pg_restore -U botparty -d botparty --exit-on-error --no-owner < ../before.dump
docker compose up -d --no-build
```

This needs the old images, so do not run `docker image prune -a` before you are sure.

An installation that still runs PostgreSQL 16 needs `./scripts/upgrade-postgres-16-to-18.sh` after
`git pull` and before the update. It copies the database into a new volume, compares the row counts
and leaves the old volume untouched.

## Backup and restore

A backup contains the database, pictures, recordings, `.env` and all secrets, encrypted with
`docker/secrets/backup_encryption_key`.

**Keep a copy of that key somewhere else, for example in a password manager.** Without it nobody can
open the backups. Copy the backups to another computer too.

Every night at 3 (`./ops.sh setup` prints this line with your folder, add it with `crontab -e`):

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

It must send the headers `Host`, `X-Real-IP` with the address of the visitor and
`X-Forwarded-Proto: https`, and reach BotParty from a private address.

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
