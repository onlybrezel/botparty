# Changelog

All notable operator-facing changes are recorded here. Releases use semantic version tags and link this file from the GitHub release description.

## Unreleased

### For viewers

- BotParty app for Android and iPhone. The video fills the whole screen while you drive, the phone turns by itself, and the controls can be felt.
- New look for the whole site, light and dark. In the room, the video is as large as the screen allows, with the line and the chat next to it. On phones, the room has no menu bar.
- On phones, the video, the controls and the chat are on one page instead of behind tabs.
- Robot football at `/arena`: three against three, live in the browser, without an account. Computer players fill the free places.
- In the arena, power-ups (magnet, boxing glove, ice, giant), wrecking opponents at full boost, flips, special rounds and a replay after every goal.
- In the arena, you play under your own name when you are signed in. The list of players shows who is a person and who is a bot, and the match says who joined and who left.
- Short messages in the arena: number keys or the speech bubble at the top. They appear above the robot.
- **Invite friends** in the arena gives a link into the same match.
- On phones, the driving controls are directly below the video and no longer cut off at the bottom.
- The start page shows how many people are waiting, and when an offline robot was last online.
- Robots with two cameras show both: one large, one in the corner. A click on the small one swaps them, and the button next to the camera names hides it.
- On iPhones, **Open room**, the back button and other links work again on pages with a video. The video player kept the browser busy all the time.
- While you wait or drive, the phone screen stays on, and the browser tab says when it is your turn. One click in the line turns on a notification.
- If you lose your place because the connection was gone, the room says so. Before, it could keep showing the old place.
- Own movement buttons such as `arm_up` work like the arrows: the robot moves as long as the driver holds them.
- XY pads work. Sliders and pads always deliver the last value, and keep the robot moving while they are held.
- The room says **Waking up the camera…** when a paused robot starts its video again.
- If one of two cameras shows nothing, the other stays usable and the missing one is requested again.
- If nobody is waiting, you keep driving when your time is up.
- More people on the same network can watch without an account.
- The page says so before an update of the website starts.
- In the arena, your robot stops when you switch to another tab.
- You stay signed in when the phone was locked for a while, and chat messages no longer appear twice after a reconnect.
- **Tap to play** appears when the browser does not start the video by itself.
- After a ban is lifted, the room opens again without a reload.
- Arrows, time and emergency stop are directly below the video; the robot's own buttons have their own area.
- With the phone held sideways, the chat opens next to the video.
- The name of the selected camera is readable on any picture.
- Rooms with a password or an invite show the picture of the robot.
- Guests can create an account from the robot page and come back to it.
- The start page updates itself. Robots without a working picture show their first letter.
- Menus, dialogs and messages open and close softly. Notifications show when they arrived and which are new.
- On phones, the menu opens over the page instead of pushing it down.
- Changing pages no longer flashes a loading circle when the page is there quickly.
- The site can show a notice to all visitors. It can be closed.
- The room shows the names of the people who are watching. **Invite friends** copies the link of an open robot, and owners find **Edit robot** next to it.
- **Stream stats** next to the sound button shows frames, bitrate, buffer and lost packets of the last two minutes as graphs, with picture size, ping and how often the picture froze.
- Moderators can send you a message. It arrives in the notifications.
- A message removed by a moderator disappears from the open chat at once.
- Robots you were invited to are on your start page under **Shared with you**. You can leave them there again.

### For robot owners

- A phone can be the robot: scan the code next to the connection code with the BotParty Robot app.
- Robot settings are one simple list. Unsaved changes are shown and can be discarded.
- Under **Advanced**, choose the picture of each camera (Smooth, Balanced, Sharp or Data saver) and whether all cameras are sent or only one. Each choice says what it costs. Needs robot client 0.4.
- The same place shows how many pictures per second really arrive, and says so when cameras get in each other's way on USB, the processor is busy or the room is too dark.
- If a camera shows no picture, or the motors do not work, the robot page says why.
- **Efficiency mode** under **Advanced**: the video pauses while nobody is watching and starts again when someone opens the room. It is on by default. Needs robot client 0.4.
- You get a notification when someone else presses the emergency stop.
- A robot that was online before shows since when it is offline and what to check, instead of the install steps.
- The old "Video quality" is gone. "High" never had an effect, because the robot kept to its own lower limit.
- A robot with a password, an invite link or a list of people keeps it when you make it private and public again. Before, it was open to everyone afterwards.
- The queue of a robot that is only reachable by link is only visible with the link.
- **My robots** shows pictures and a **Settings** button.
- In the list of controls, each button is one line. Tap it to edit or delete it.
- The emergency stop says that it stops the robot for everyone.
- More text for a report you already sent is added to it.
- The start page also lists your own private robots, marked as private. Only you see them there.
- New tab **Activity** for each robot: who drives, who waits, the turns of this week, the last drivers, bans and timeouts.
- There you can end a turn, clear the line or remove someone from it, stop and release the robot, and time out or ban a driver.
- A pause between chat messages, from 5 to 60 seconds.
- Buttons can be copied from another of your robots.
- Under **Who can enter**, "Only people I add" has an invite link. Whoever opens it and signs in is added to the list. People you add by name get a notification. When you remove someone, the link changes.
- A robot you make private is gone from the start page at once. Before, it could stay there for up to five seconds.
- When you close a room with people in it, the page says who is there and asks whether signed-in people may stay.
- The picture of a robot for invited people is only shown to them.

### For server operators

- Updating from 0.1.3: see [Running a server](docs/runbook.md#from-013-or-older). The old `.env` keeps working; `./ops.sh setup` shortens it and saves a copy.
- New container `arena` for the robot football. It needs about 200 MB of memory and nothing to set up.
- Setup asks eight questions instead of twenty. Running it again keeps all passwords and keys.
- `./ops.sh` has seven commands: `setup`, `start`, `stop`, `update`, `backup`, `restore`, `check`.
- `restore` really restores a server, also into an empty installation. Backups now contain `.env` and the secrets, encrypted.
- `update` builds on the server and saves a backup before the database changes.
- BotParty comes back after a reboot, and starts on servers with fewer than four CPU cores.
- Certificates are requested and renewed without stopping the website.
- Recording, OBS cameras and monitoring are optional. Recording is off until you switch it on.
- LiveKit 1.14.1 with a single UDP port (50000) for all viewers. Needs Docker Engine 28.1.
- The addresses in `.env` have no path any more; the update corrects them.
- OBS can use `https://DOMAIN/whip` directly.
- The key of an OBS camera no longer appears in the logs.
- Settings that had no effect are gone, the retention periods now work.
- Pictures and recordings are always kept on the server; other S3 storage is no longer supported.

- Changing the admin address no longer stops the server from starting.
- With Let's Encrypt, an expired certificate or a new domain no longer blocks `start` and `update`; the renewal needs the running server.
- `update` works after `start` was run more than once.
- A new mail password from `setup` is used after `./ops.sh start`.
- Stripe refunds and lost disputes made in the Stripe dashboard take back the right number of credits.
- From a report, moderators can open the room, time out or ban the person and remove their chat messages. They are notified about new reports.
- Paid commands that got stuck are refunded within about two minutes.
- `./ops.sh setup` prints the line for nightly backups.
- A failed `update` also brings back the previous version of the robot football.
- Moderation opens with an overview of all live rooms. Turns, lines and the emergency stop can be handled there.
- The chat of all rooms that are not private can be read and searched, and single messages can be removed.
- Timeouts from 10 minutes to 30 days. The chat messages of the person can be removed in the same step.
- A page for every person with robots, bans and reports. People and robot owners can be sent a message.
- Closed reports can be opened again.
- A log shows what moderators and admins did. It is kept for 180 days.
- Admins can stop new accounts, turn off the chat for guests, block words, show a notice on the site and sign a person out on all devices.
- The update adds one database table.
- The web server asks the API before each video connection. After a ban, or when a robot becomes private, an old video access stops working at once instead of after up to 15 minutes.

### Removed

- Several API processes, `API_WORKERS` and the performance test matrix.
- Loki, Promtail and the Grafana dashboard.
- The approval references in `.env` and the preflight command.
- Tracing and the `OTEL_*` settings.

### For developers

- `./check.sh` runs only what changed since it last passed, and `./check.sh --full` takes about half the time. Firefox and WebKit run the tests that depend on the browser, Chromium runs all of them.
- Tests are no longer copied into the images.
- `./check.sh` replaces the old GitHub workflows and the PowerShell runner. One small workflow runs it for every pull request.
- The full check fails on packages with known security holes and names the commit it checked.

### Added

- MIT license and standard contribution, support, conduct, issue, and pull request files.

- Durable notifications for queue turns, robot state, and financial events with in-app, browser, email, quiet-hour, retry, and preference handling.
- Consent-gated first-party product analytics, funnel dashboard, immediate withdrawal deletion, and retention enforcement.
- Host go-live checklist covering robot connection, video, control, emergency-stop verification, schedule, access policy, and moderation readiness.
- Full account export, wallet reconciliation views, filters, and CSV export.
- Prometheus/Alertmanager configuration, dependency-aware readiness, web bundle budgets, and Lighthouse gates.
- Consent-gated field Web Vitals with p75 reporting, route request budgets, and visibility-aware polling limits.
- Cross-browser functional, accessibility, responsive, and visual-regression coverage for the complete frontend route set.

### Changed

- Updated the workspace, CI, and container builds to pnpm 11.20 and moved dependency overrides to `pnpm-workspace.yaml`.
- Consolidated project documentation under `docs/` and reduced the repository root to entry-point files and runtime configuration.
- Replaced MinIO with SeaweedFS mini (S3-compatible) for object storage. Thumbnails and LiveKit recordings use private buckets on `seaweedfs:8333`. Public `/storage/` remains blocked; media is served only through authorized API streams. Backup/restore and readiness checks use the S3 API instead of MinIO-specific health endpoints.
- Active turns now use Redis leases and fencing tokens across API replicas.
- Billing, donations, payouts, and paid controls are fail-closed and use atomic idempotent ledger transitions.
- Robot, LiveKit, email, stream, and webhook credentials are hashed or AEAD-encrypted and revocable.
- Multi-camera playback uses LiveKit adaptive streaming, dynacast, and demand-based quality.
- Public routes no longer prefetch unrelated route bundles; card and staff animations use lightweight CSS instead of a shared animation runtime.
- Explore and Login use static rendering on their core routes; filtered discovery remains server-rendered on a dedicated, backward-compatible search route.
- Offline and maintenance rooms use a lightweight server-rendered view; live room controls and video initialize only for connected robots.
- Dashboard diagnostics use visibility-aware, non-overlapping polling and clear stale robot context between selections.
- Background polling pauses while offline and resumes on reconnect; completed auth navigations no
  longer carry cancelled prefetches into the next workflow.
- Confirmed staff account edits update the visible row immediately instead of waiting for unrelated
  runtime and container telemetry refreshes.
- Account deletion anonymizes identity while preserving required financial records.
- Navigation, dashboard, staff, settings, session, wallet, room, form, error, empty, mobile, and zoom layouts now use clearer hierarchy and responsive action grouping without removing functions.

### Security

- Global CSRF enforcement, database-backed access-token validation, redirect-safe webhook delivery, login lockout isolation, strict CSP, and payment-only raw-body capture.
- Production startup now validates required secrets, legal operator data, SMTP, public HTTPS/WSS URLs, provider groups, and feature flags.
- Authentication mutations are never transmitted without a successfully parsed CSRF token, including
  when a canonical page redirect interrupts the initial session bootstrap.
- Valid CSRF cookies remain stable across browser tabs, malformed values are replaced, and local
  authentication mutations use an explicit same-origin transport mode.
- The theme bootstrap no longer mutates transient DOM state before React hydration.

### Removed

- Unconfigured Sentry hooks and the inactive service worker.
- Subscription endpoints and unsupported latency, refund, subscription, and automatic-safety claims.
