import type { CameraPicture } from '@botparty/shared';

export type GuestAccess = 'ALL' | 'AUTHENTICATED' | 'DISABLED';

export interface RobotAccessPolicy {
  video: GuestAccess;
  control: GuestAccess;
  chat: GuestAccess;
  /** Pause between two chat messages of the same viewer */
  chatPauseSec: number;
}

export interface RobotStreamCameraDescriptor {
  id: string;
  label?: string | undefined;
  role?: string | undefined;
  enabled?: boolean | undefined;
  publishMode?: string | undefined;
}

export interface RobotStreamPolicy {
  targetBitrateKbps: number | null;
  activeCameraId?: string | undefined;
  sendCameras?: 'ALL' | 'ONE' | undefined;
  pictures?: Record<string, CameraPicture> | undefined;
  efficiencyMode?: boolean | undefined;
  cameras?: RobotStreamCameraDescriptor[] | undefined;
}

export interface RoomAccessGrant {
  token: string;
  expiresAt: string;
}

export interface ChatHistoryMessage {
  id: string;
  userId: string;
  username: string;
  content: string;
  timestamp: number;
  clientMessageId?: string;
}

export interface ChatHistoryPage {
  messages: ChatHistoryMessage[];
  nextCursor: number | null;
  nextCursorId: string | null;
  hasMore: boolean;
}

export interface AllowedUserSummary {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  addedAt: string;
}

export type RobotActionType =
  | 'restart_video'
  | 'restart_control'
  | 'restart_chat'
  | 'set_log_stream'
  | 'reset_safety';

export interface RobotActionPayload {
  type: RobotActionType;
  durationSec?: number | undefined;
}
