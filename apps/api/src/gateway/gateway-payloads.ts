import { LIMITS, WS_MIN_SUPPORTED_PROTOCOL_VERSION } from '@botparty/shared';
import { z } from 'zod';

export const roomJoinSchema = z.object({
  robotId: z.string().uuid(),
  accessToken: z.string().min(1).nullish(),
  protocolVersion: z.number().int().min(WS_MIN_SUPPORTED_PROTOCOL_VERSION).max(1024).default(WS_MIN_SUPPORTED_PROTOCOL_VERSION),
  roomAccessToken: z.string().min(1).max(1024).nullish(),
  guestSessionId: z.string().max(64).nullish(),
  /** The page believes it is signed in and must not become a guest unnoticed. */
  signedIn: z.boolean().nullish(),
});

export const robotClaimSchema = z.object({
  robotAuthToken: z.string().min(1),
  protocolVersion: z.number().int().min(WS_MIN_SUPPORTED_PROTOCOL_VERSION).max(1024).default(WS_MIN_SUPPORTED_PROTOCOL_VERSION),
});

// Any subset of these fields is fine. Unknown, null and malformed values are dropped.
const text = (max: number) => z.string().max(max).optional().catch(undefined);
const number = z.number().finite().optional().catch(undefined);
const flag = z.boolean().optional().catch(undefined);

export const robotTelemetrySchema = z.object({
  clientVersion: text(64),
  gitBranch: text(128),
  gitCommit: text(64),
  gitDirty: flag,
  botpartyStreamerVersion: text(64),
  streamerVersion: text(64),
  pythonVersion: text(64),
  cpuPercent: number,
  memoryPercent: number,
  temperatureC: number,
  uptimeSec: number,
  controlConnected: flag,
  livekitConnected: flag,
  commandsReceived: number,
  cameraFrames: number,
  cameras: z.array(z.unknown()).max(16).optional().catch(undefined),
  emergencyStopped: flag,
  motorProblem: text(300),
});

export const controlAckSchema = z.object({
  commandId: z.string().uuid(),
  status: z.enum(['ACK', 'NACK']),
});

export const emergencyStopSchema = z.object({
  robotId: z.string().uuid(),
});

export const WS_EVENT_TYPE_LIMITS: Record<string, { normal: number; privileged: number }> = {
  generic: { normal: LIMITS.WS_EVENT_RATE_LIMIT, privileged: LIMITS.WS_EVENT_RATE_LIMIT_ADMIN },
  'room:join': { normal: 5, privileged: 10 },
  'robot:claim': { normal: 2, privileged: 4 },
  'robot:heartbeat': { normal: 6, privileged: 12 },
  'robot:telemetry': { normal: 4, privileged: 8 },
  robotActionsPull: { normal: 4, privileged: 8 },
  control: { normal: 30, privileged: 45 },
  estop: { normal: 4, privileged: 8 },
  chat: { normal: 6, privileged: 12 },
};
