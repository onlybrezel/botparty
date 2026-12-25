import type {
  CameraPicture,
  RobotActivity,
  RobotStreamCameraConfig,
  RobotTelemetryPoint,
  RoomAction,
} from '@botparty/shared';
import { api, type ControlButtonRecord, type RobotManaged } from '@/lib/api';

// Calls and types used by the owner dashboard, the staff pages and the help page.

export const INSTALL_COMMAND =
  'curl -fsSL https://github.com/onlybrezel/botparty-client/releases/latest/download/install.sh | sudo sh';

export type GoLiveStepId = 'connected' | 'camera' | 'command' | 'emergencyStopTested';

export type OwnerRobot = RobotManaged & {
  goLive?: Record<GoLiveStepId, boolean>;
  takenOffline?: boolean;
};

export type Audience = 'ALL' | 'AUTHENTICATED' | 'DISABLED';

export type RobotUpdate = {
  name?: string;
  slug?: string;
  description?: string;
  visibility?: 'PUBLIC' | 'UNLISTED' | 'PRIVATE';
  accessMode?: 'OPEN' | 'PASSWORD' | 'LINK_ONLY' | 'ALLOWED_USERS';
  accessPassword?: string;
  queueMode?: 'FIRST_COME' | 'VOTING' | 'DISABLED';
  maxTurnTime?: number;
  tags?: string[];
  acl?: { video: Audience; control: Audience; chat: Audience; chatPauseSec?: number };
  stream?: {
    targetBitrateKbps?: number | null;
    activeCameraId?: string;
    sendCameras?: 'ALL' | 'ONE';
    pictures?: Record<string, CameraPicture>;
    efficiencyMode?: boolean;
    cameras?: RobotStreamCameraConfig[];
  };
};

export type OwnerActionType =
  | 'restart_video'
  | 'restart_control'
  | 'restart_chat'
  | 'reset_safety'
  | 'set_log_stream';

export type OwnerTelemetry = Partial<RobotTelemetryPoint> & { emergencyStopped?: boolean };

export type RobotReport = {
  id: string;
  reason: string;
  details?: string | null;
  createdAt: string;
  robot?: { id: string; name: string; slug: string; takenOffline?: boolean } | null;
  user?: { id: string; username: string } | null;
  reporter?: { id: string; username: string } | null;
};

export type FailedRequest = {
  message: string;
  field: string | null;
  missingSteps: GoLiveStepId[] | null;
};

const GO_LIVE_STEP_IDS: readonly string[] = [
  'connected',
  'camera',
  'command',
  'emergencyStopTested',
] satisfies GoLiveStepId[];

export function readError(error: unknown, fallback: string): FailedRequest {
  const details: Record<string, unknown> =
    typeof error === 'object' && error !== null ? { ...error } : {};
  const steps = details['missingSteps'];
  return {
    message: error instanceof Error && error.message ? error.message : fallback,
    field: typeof details['field'] === 'string' ? details['field'] : null,
    missingSteps:
      Array.isArray(steps) && steps.length > 0
        ? steps.filter((step): step is GoLiveStepId => GO_LIVE_STEP_IDS.includes(String(step)))
        : null,
  };
}

const send = (method: 'POST' | 'PUT' | 'PATCH', body: unknown = {}) => ({
  method,
  body: JSON.stringify(body),
});

export const ownerApi = {
  createRobot: (name: string) => api.request<OwnerRobot>('/robots', send('POST', { name })),

  updateRobot: (id: string, data: RobotUpdate) =>
    api.request<OwnerRobot>(`/robots/${id}`, send('PUT', data)),

  updateRobotAsStaff: (id: string, data: RobotUpdate) =>
    api.request<OwnerRobot>(`/robots/admin/${id}`, send('PUT', data)),

  confirmEmergencyStopTest: (id: string) =>
    api.request<unknown>(`/robots/${id}/emergency-stop-tested`, send('POST')),

  runAction: (id: string, type: OwnerActionType, durationSec?: number) =>
    api.request<{ alreadyQueued?: boolean }>(
      `/robots/${id}/actions`,
      send('POST', { type, ...(durationSec === undefined ? {} : { durationSec }) }),
    ),

  getTelemetry: (id: string) =>
    api.request<{ latest: OwnerTelemetry | null }>(`/robots/${id}/telemetry`),

  getActivity: (id: string) => api.request<RobotActivity>(`/robots/${id}/activity`),

  runRoomAction: (id: string, action: RoomAction) =>
    api.request<unknown>(`/robots/${id}/room/${action}`, send('POST')),

  removeFromLine: (id: string, userId: string) =>
    api.request<unknown>(`/robots/${id}/line/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  copyControls: (id: string, fromRobotId: string) =>
    api.request<ControlButtonRecord[]>(`/controls/robot/${id}/copy`, send('POST', { fromRobotId })),

  createWebhook: (id: string, data: { url: string; events: string[] }) =>
    api.request<{ id: string; url: string; events: string[]; secret: string }>(
      `/robots/${id}/webhooks`,
      send('POST', data),
    ),

  getOpenReports: () => api.request<RobotReport[]>('/moderation/reports?status=OPEN'),

  getSystemChecks: () => api.request<{ checks: Record<string, string> }>('/health'),

  resolveReport: (id: string) =>
    api.request<unknown>(`/moderation/reports/${id}`, send('PATCH', { status: 'RESOLVED' })),

  takeRobotOffline: (id: string) =>
    api.request<unknown>(`/moderation/robots/${id}/offline`, send('POST')),

  allowRobotAgain: (id: string) =>
    api.request<unknown>(`/moderation/robots/${id}/online`, send('POST')),
};
