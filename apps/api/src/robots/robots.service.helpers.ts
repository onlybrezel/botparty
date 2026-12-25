import type { CameraPicture, RobotGoLive } from '@botparty/shared';
import type { Prisma } from '@botparty/prisma';
import { inputError } from '../common/input-error';
import { parseJsonRecord } from '../common/json-value';
import type { GuestAccess, RobotStreamCameraDescriptor } from './robots.types';
import { mergeRobotMetadata, normalizeRobotMetadata } from './robot-metadata.schema';
import { normalizePublicRobotStatus, normalizePublicViewerCount } from './robot-public-state';
import { SLUG_PROFANITY_TERMS } from './profanity-terms';

/** New robots: everyone may watch, driving and chatting needs an account. */
export const NEW_ROBOT_ACCESS = {
  video: 'ALL',
  control: 'AUTHENTICATED',
  chat: 'AUTHENTICATED',
} as const;

export const PUBLIC_ROBOT_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  thumbnailUrl: true,
  status: true,
  lastOnlineAt: true,
  visibility: true,
  takenOffline: true,
  accessMode: true,
  queueMode: true,
  maxTurnTime: true,
  metadata: true,
  tags: true,
  viewerCount: true,
  createdAt: true,
  owner: {
    select: { id: true, username: true, displayName: true, avatarUrl: true },
  },
  _count: { select: { queueEntries: true } },
} satisfies Prisma.RobotSelect;

const TELEMETRY_FRESH_MS = 180_000;

export const DEFAULT_ROBOT_CONTROLS = [
  { label: 'Forward', command: 'forward', hotKey: 'w', icon: '▲', position: 0 },
  { label: 'Left', command: 'left', hotKey: 'a', icon: '◀', position: 1 },
  { label: 'Back', command: 'backward', hotKey: 's', icon: '▼', position: 2 },
  { label: 'Right', command: 'right', hotKey: 'd', icon: '▶', position: 3 },
] as const;

const ROBOT_TEXT_PROFANITY_TERMS = Array.from(new Set(SLUG_PROFANITY_TERMS));

type RobotAclPatch = {
  video?: GuestAccess | undefined;
  control?: GuestAccess | undefined;
  chat?: GuestAccess | undefined;
  chatPauseSec?: number | undefined;
};

type RobotStreamPatch = {
  targetBitrateKbps?: number | null | undefined;
  activeCameraId?: string | null | undefined;
  sendCameras?: 'ALL' | 'ONE' | undefined;
  pictures?: Record<string, CameraPicture> | undefined;
  efficiencyMode?: boolean | undefined;
  cameras?: RobotStreamCameraDescriptor[] | undefined;
};

/** Changes only the values that were sent. A null camera means "no preference". */
export function mergeRobotMetadataPatch(
  current: unknown,
  acl?: RobotAclPatch,
  stream?: RobotStreamPatch,
): Record<string, unknown> {
  const streamPatch = stream ? sentValues(stream) : undefined;
  if (streamPatch?.['activeCameraId'] === null) streamPatch['activeCameraId'] = undefined;
  return mergeRobotMetadata(current, {
    ...(acl ? { access: sentValues(acl) } : {}),
    ...(streamPatch ? { stream: streamPatch } : {}),
  }) as Record<string, unknown>;
}

function sentValues(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

export function stripRobotWriteFields(data: {
  name?: string | undefined;
  description?: string | undefined;
  thumbnailUrl?: string | undefined;
  visibility?: 'PUBLIC' | 'UNLISTED' | 'PRIVATE' | undefined;
  accessMode?: 'OPEN' | 'PASSWORD' | 'LINK_ONLY' | 'ALLOWED_USERS' | undefined;
  queueMode?: 'FIRST_COME' | 'VOTING' | 'DISABLED' | undefined;
  maxTurnTime?: number | undefined;
  tags?: string[] | undefined;
}) {
  return {
    ...(data.name === undefined ? {} : { name: data.name }),
    ...(data.description === undefined ? {} : { description: data.description }),
    ...(data.thumbnailUrl === undefined ? {} : { thumbnailUrl: data.thumbnailUrl }),
    ...(data.visibility === undefined ? {} : { visibility: data.visibility }),
    ...(data.accessMode === undefined ? {} : { accessMode: data.accessMode }),
    ...(data.queueMode === undefined ? {} : { queueMode: data.queueMode }),
    ...(data.maxTurnTime === undefined ? {} : { maxTurnTime: data.maxTurnTime }),
    ...(data.tags === undefined ? {} : { tags: data.tags }),
  };
}

export function assertRobotTextAllowed(input: {
  name?: string | undefined;
  description?: string | undefined;
  tags?: string[] | undefined;
}) {
  assertFieldModeration('name', input.name);
  assertFieldModeration('description', input.description);
  for (const tag of input.tags ?? []) {
    assertFieldModeration('tags', tag);
  }
}

function assertFieldModeration(field: 'name' | 'description' | 'tags', value?: string) {
  if (!value) {
    return;
  }

  const normalized = normalizeModerationText(value);
  if (!normalized) {
    return;
  }

  const compact = normalized.replace(/[\s_-]+/g, '');
  const blocked = ROBOT_TEXT_PROFANITY_TERMS.some((term) => normalized.includes(term) || compact.includes(term));
  if (!blocked) {
    return;
  }

  throw inputError(field, 'This contains a word that is not allowed.');
}

function normalizeModerationText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type RobotRow = {
  status: string;
  lastOnlineAt: Date | null;
  viewerCount: number;
  metadata: unknown;
};

function publicState(robot: RobotRow) {
  // Everything else in the metadata, such as the bound device, stays on the server.
  const { access, stream } = normalizeRobotMetadata(robot.metadata);
  return {
    metadata: { ...(access ? { access } : {}), ...(stream ? { stream } : {}) },
    status: normalizePublicRobotStatus(robot.status, robot.lastOnlineAt),
    viewerCount: normalizePublicViewerCount(robot.status, robot.lastOnlineAt, robot.viewerCount),
  };
}

export function goLiveChecks(
  robot: { status: string; lastOnlineAt: Date | null; emergencyStopTestedAt: Date | null },
  rawTelemetry: string | null,
): RobotGoLive {
  const latest = rawTelemetry ? parseJsonRecord(rawTelemetry) : null;
  const telemetry =
    typeof latest?.['ts'] === 'number' && Date.now() - latest['ts'] < TELEMETRY_FRESH_MS ? latest : null;
  const status = normalizePublicRobotStatus(robot.status, robot.lastOnlineAt);
  return {
    connected: status === 'ONLINE' || status === 'BUSY',
    camera: Number(telemetry?.['cameraFrames'] ?? 0) > 0,
    command: Number(telemetry?.['commandsReceived'] ?? 0) > 0,
    emergencyStopTested: robot.emergencyStopTestedAt !== null,
  };
}

/** The robot for its owner and staff, without any secret. */
export function toManagedRobot<
  T extends RobotRow & {
    accessPassword: string | null;
    claimTokenHash: string;
    deviceTokenVersion: number;
    emergencyStopTestedAt: Date | null;
  },
>(robot: T, rawTelemetry: string | null) {
  const {
    accessPassword: _password,
    claimTokenHash: _claimToken,
    deviceTokenVersion: _tokenVersion,
    emergencyStopTestedAt: _testedAt,
    ...rest
  } = robot;
  void _password;
  void _claimToken;
  void _tokenVersion;
  void _testedAt;
  return { ...rest, ...publicState(robot), claimToken: null, goLive: goLiveChecks(robot, rawTelemetry) };
}

export function toPublicRobot<
  T extends RobotRow & {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    thumbnailUrl: string | null;
    visibility: string;
    takenOffline: boolean;
    accessMode: string;
    queueMode: string;
    maxTurnTime: number;
    tags: string[];
    createdAt: Date;
    _count?: { queueEntries: number };
    owner: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    };
  },
>(robot: T) {
  const state = publicState(robot);
  // Whoever drives keeps the first place in the queue until the turn ends.
  const drivers = state.status === 'BUSY' ? 1 : 0;
  return {
    id: robot.id,
    name: robot.name,
    slug: robot.slug,
    description: robot.description,
    thumbnailUrl: robot.thumbnailUrl,
    visibility: robot.visibility,
    takenOffline: robot.takenOffline,
    accessMode: robot.accessMode,
    queueMode: robot.queueMode,
    maxTurnTime: robot.maxTurnTime,
    tags: robot.tags,
    ...state,
    ...(robot._count
      ? {
          waitingCount:
            state.status === 'OFFLINE' ? 0 : Math.max(0, robot._count.queueEntries - drivers),
        }
      : {}),
    lastOnlineAt: robot.lastOnlineAt?.toISOString() ?? null,
    owner: {
      id: robot.owner.id,
      username: robot.owner.username,
      displayName: robot.owner.displayName,
      avatarUrl: robot.owner.avatarUrl,
    },
    createdAt: robot.createdAt.toISOString(),
  } as const;
}

/** Live robots first, otherwise the order stays. */
export function liveFirst<T extends { status: string }>(robots: T[]): T[] {
  const isLive = (robot: T) => robot.status === 'ONLINE' || robot.status === 'BUSY';
  return [...robots.filter(isLive), ...robots.filter((robot) => !isLive(robot))];
}
