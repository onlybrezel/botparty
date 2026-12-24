// Shared API response and request types for the BotParty web client.
// Imported by api.ts (ApiClient) and can be used directly in components for typed state.
import type { RobotPublic, RobotStreamCameraConfig, RobotTelemetryPoint, UserPublic } from '@botparty/shared';

export type {
  ActiveSessionRecord,
  AdminRecordingFile,
  AdminRobotRecordingStatus,
  AllowedUserRecord,
  ControlButtonRecord,
  PlatformStats,
  RobotCameraIngress,
  RobotTelemetryPoint,
  RoomAccessGrant,
} from '@botparty/shared';

export type RobotActionType =
  | 'restart_video'
  | 'restart_control'
  | 'restart_chat'
  | 'reset_safety'
  | 'update_client'
  | 'set_log_stream';

export interface RobotManaged extends RobotPublic {
  claimToken: string | null;
  inviteCode: string | null;
  streamKey: string | null;
  metadata: {
    access?: {
      video?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      control?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      chat?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      estop?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
    };
    stream?: {
      targetBitrateKbps?: number;
      activeCameraId?: string;
      cameras?: RobotStreamCameraConfig[];
    };
  } | null;
  accessPassword: string | null;
  livekitRoom: string | null;
  isFeatured: boolean;
  recordSessions: boolean;
  aiAssistEnabled: boolean;
  ros2Enabled: boolean;
  updatedAt: string;
}

export interface RobotWebhookRecord {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
  secretPreview: string;
}

export interface RobotWebhookCreateResponse extends RobotWebhookRecord {
  secret: string;
}

export interface UserSessionRecord {
  id: string;
  status: 'ACTIVE' | 'ENDED' | 'RECORDING';
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  recordingUrl: string | null;
  _count?: { recordings: number };
  peakViewers: number;
  totalCommands: number;
  avgLatencyMs: number | null;
  robot: {
    id: string;
    name: string;
    slug: string;
    thumbnailUrl: string | null;
  };
}

export interface UserSessionDetail extends UserSessionRecord {
  metadata: Record<string, unknown> | null;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  robot: UserSessionRecord['robot'] & {
    owner: {
      id: string;
      username: string;
      displayName: string | null;
    };
  };
  replayCandidates: Array<{
    fileName: string;
    sizeBytes: number;
    modifiedAt: string;
    robotId: string | null;
    cameraId: string | null;
    recordedAt: string | null;
    playbackPath: string;
    playbackExpiresAt: string;
  }>;
}

export interface RobotMutationInput {
  name?: string;
  slug?: string;
  description?: string;
  thumbnailUrl?: string;
  visibility?: 'PUBLIC' | 'UNLISTED' | 'PRIVATE';
  accessMode?: 'OPEN' | 'PASSWORD' | 'LINK_ONLY' | 'ALLOWED_USERS';
  queueMode?: 'FIRST_COME' | 'VOTING' | 'DISABLED';
  maxTurnTime?: number;
  maxViewers?: number;
  maxControllers?: number;
  scheduleStart?: string | null;
  scheduleEnd?: string | null;
  timezone?: string;
  tags?: string[];
  acl?: {
    video: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
    control: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
    chat: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
    estop: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
  };
  stream?: {
    targetBitrateKbps?: number;
    activeCameraId?: string;
    cameras?: RobotStreamCameraConfig[];
  };
  accessPassword?: string;
}

export interface RobotChatHistoryPage {
  messages: Array<{
    id?: string;
    userId: string;
    username: string;
    content: string;
    timestamp: number;
  }>;
  nextCursor: number | null;
  nextCursorId?: string | null;
  hasMore: boolean;
}

// Re-export shared types that are used alongside API types in components
export type { UserPublic };
