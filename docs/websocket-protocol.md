# BotParty WebSocket Protocol

This document describes the BotParty realtime protocol used on the API gateway websocket endpoint.

## Endpoint

- Path: `/ws`
- Transport: WebSocket (JSON messages)
- Message envelope:

```json
{
  "event": "room:join",
  "data": { "robotId": "uuid", "protocolVersion": 1 }
}
```

## Authentication

- Browser viewers can join as authenticated users (JWT) or guests.
- Robots authenticate via `robot:claim` with a `robotAuthToken`. The newest connection of a robot replaces an older one.
- Access and moderation checks are enforced server-side per event.
- Authenticated viewer sockets are revalidated periodically; expired or revoked access tokens are disconnected with `error: { message: "Invalid session token" }`.

## Rate Limits

- Global window: 1000 ms
- Generic limit: 30 events/window (normal), 60 (staff/robot)
- Event buckets:
  - `room:join`: 5 normal, 10 privileged
  - `robot:claim`: 2 normal, 4 privileged
  - `robot:heartbeat`: 6 normal, 12 privileged
  - `robot:telemetry`: 4 normal, 8 privileged
  - `robot:actions:pull`: 4 normal, 8 privileged
  - `control` bucket (`control:command`): 30 normal, 45 privileged
  - `estop` bucket (`control:emergency-stop`): 4 normal, 8 privileged
  - `chat` bucket (`chat:message`): 6 normal, 12 privileged

## Client to Server Events

| Event | Payload (shape) | Auth | Notes |
|---|---|---|---|
| `room:join` | `{ robotId, protocolVersion?, accessToken?, roomAccessToken?, guestSessionId?, signedIn? }` | Optional | Joins the room. Guests send the `guestSessionId` they also use for HTTP requests. The session cookie is used when there is no `accessToken`. With `signedIn: true` and no valid login the answer is `error` with `Invalid session token` instead of joining as a guest. |
| `robot:claim` | `{ robotAuthToken, protocolVersion? }` | Robot token | Identifies the connection as this robot. |
| `robot:heartbeat` | `{}` | Claimed robot | Keeps the robot marked as online. |
| `robot:telemetry` | Any of `clientVersion`, `gitBranch`, `gitCommit`, `gitDirty`, `pythonVersion`, `cpuPercent`, `memoryPercent`, `temperatureC`, `uptimeSec`, `controlConnected`, `livekitConnected`, `commandsReceived`, `cameraFrames`, `emergencyStopped` | Claimed robot | Unknown, null and malformed fields are ignored. |
| `robot:actions:pull` | `{}` | Claimed robot | Asks for queued actions. New actions are also sent without asking. |
| `control:command` | `{ robotId, commandId, command, buttonId?, value? }` | Driver, or by button access | `commandId` is a UUID. A `timestamp` is accepted and ignored: clocks are never compared. |
| `control:ack` | `{ commandId, status, message? }` | Claimed robot | `status` is `ACK` or `NACK`. Only paid commands wait for it. |
| `control:emergency-stop` | `{ robotId }` | Driver, owner, staff | Without a queue, anyone who may drive. |
| `chat:message` | `{ robotId, content, clientMessageId }` | Depends on robot policy | Undelivered messages are answered with `error`, code `CHAT_NOT_SENT`. The robot can require a pause between messages, and the site can stop guests from writing. |

Queue, votes, moderation and robot actions go through the HTTP API.

## Server to Client Events

| Event | Payload (shape) | Notes |
|---|---|---|
| `error` | `{ message, code?, ... }` | `EMERGENCY_STOPPED`: the command was refused. `CHAT_NOT_SENT` with `clientMessageId`: the message was not delivered. |
| `room:join` | `{ ok, viewerCount, status, emergencyStop, recording, turn, ... }` | Reply to a join. `status` is `ONLINE`, `BUSY` or `OFFLINE`. `emergencyStop` is `{ by, at }` or `null`; `turn` is `{ sessionId, userId, username, expiresAt }` or `null`. |
| `presence:join` / `presence:leave` | `{ userId, username }` | First connection of a user opened, last one closed. |
| `presence:update` | `{ viewers: [...] }` | Everyone in the room, sent after joining. |
| `queue:update` | `{ queue: [...] }` | The whole queue, driver first. |
| `queue:turn-start` / `session:start` | `{ sessionId, userId, username, expiresAt, durationMs }` | A turn begins. `queue:turn-start` alone with the same `sessionId` and a later `expiresAt`: nobody waits, so the driver keeps going. |
| `queue:turn-end` | `{ userId, reason }` | `reason` is `handoff`, `timeout`, `clear` or `emergency-stop`. |
| `session:end` | `{ sessionId, userId }` | |
| `chat:message` | `{ userId, username, content, timestamp, clientMessageId, historical? }` | Messages with `historical: true` follow a join. Older ones have no `clientMessageId`. |
| `chat:removed` | `{ userId }` | Moderators removed all messages of this person. |
| `chat:message-removed` | `{ id, userId, clientMessageId, timestamp }` | Moderators removed one message. `clientMessageId` can be `null`; then `userId` and `timestamp` identify it. |
| `chat:system` | `{ message, timestamp }` | |
| `robot:status` | `{ status }` | |
| `robot:emergency-stopped` | `{ robotId, by, at }` | Commands are refused until the owner or staff releases it with the `reset_safety` action. |
| `robot:emergency-reset` | `{ robotId }` | |
| `robot:recording` | `{ robotId, active }` | Recording started or stopped. |
| `robot:controls-updated` | `{ robotId, ... }` | The buttons changed. |
| `mod:timeout`, `mod:kick`, `mod:ban`, `mod:unban` | `{ userId, ... }` | |
| `control:command-status` | `{ commandId, status, reason? }` | Paid commands: `completed`, `failed` or `duplicate`. |
| `wallet:update` | `{ balance, commandId, status }` | |
| `server:shutdown` | `{ reason, retryAfterMs, message }` | Restart. Sent when an update begins and again when the server stops, then with the same data. |

## Server to Robot Events

| Event | Payload (shape) | Notes |
|---|---|---|
| `robot:claim` | `{ success, robotId, protocolVersion, ... }` | |
| `control:command` | `{ commandId, command, buttonId?, value?, metadata?, timestamp }` | Chat arrives as command `chat` with `value: { message, sender, anonymous }`. |
| `control:emergency-stop` | `{ reason, timestamp }` | Sent again when a stopped robot reconnects. |
| `robot:actions` | `{ stream, actions: [{ id, type, createdAt, durationSec? }] }` | `stream`: `{ targetBitrateKbps, activeCameraId?, sendCameras?, pictures?, efficiencyMode? }`. With `sendCameras: "ONE"` only the active camera is sent. `pictures` maps a camera id to `SMOOTH`, `BALANCED`, `SHARP` or `DATA_SAVER`. Unless `efficiencyMode` is `false`, the robot pauses the cameras and the microphone while nobody is watching. |

## Compatibility Notes

- Event names are defined in `packages/shared/src/constants/index.ts`.
- `room:join` and `robot:claim` accept `protocolVersion`; when omitted the server assumes the minimum supported protocol version.
- Successful `room:join` and `robot:claim` responses include `{ protocolVersion, minProtocolVersion, clientProtocolVersion }`.
- Unknown events are ignored or answered with `error`.
- Clients should tolerate additional fields in server payloads for forward compatibility.
