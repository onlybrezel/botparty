import type {
  ModerationLogPage,
  ModerationSummary,
  PersonDetails,
  RobotStreamCameraConfig,
  RoomAction,
  SiteSettings,
  StaffChatPage,
} from '@botparty/shared';
import type {
  AdminRecordingFile,
  AdminRobotRecordingStatus,
  RobotActionType,
} from '../api-types';
import type { RequestFn } from './types';

export type StaffReport = {
  id: string;
  status: 'OPEN' | 'RESOLVED';
  reason: string;
  details?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  robot?: { id: string; name: string; slug: string; takenOffline?: boolean } | null;
  user?: { id: string; username: string } | null;
  reporter?: { id: string; username: string } | null;
};

const query = (values: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value) search.set(name, value);
  return search.size > 0 ? `?${search}` : '';
};

const send = (method: 'POST' | 'PUT' | 'PATCH', body: unknown = {}) => ({
  method,
  body: JSON.stringify(body),
});

export class ModerationApi {
  constructor(
    private readonly req: RequestFn,
    private readonly baseUrl: string,
  ) {}

  async getSummary() {
    return this.req<ModerationSummary>('/moderation/admin/summary');
  }

  async runRoomAction(robotId: string, action: RoomAction) {
    return this.req<{ ok: true }>(`/robots/${robotId}/room/${action}`, send('POST'));
  }

  async getReports(status: StaffReport['status']) {
    return this.req<StaffReport[]>(`/moderation/reports?status=${status}`);
  }

  async setReportStatus(id: string, status: StaffReport['status']) {
    return this.req<unknown>(`/moderation/reports/${id}`, send('PATCH', { status }));
  }

  async getChat(filter: {
    robotId?: string | undefined;
    userId?: string | undefined;
    q?: string | undefined;
    before?: string | undefined;
  }) {
    return this.req<StaffChatPage>(`/moderation/chat${query(filter)}`);
  }

  async removeMessage(id: string) {
    return this.req<{ removed: number }>(`/moderation/chat/${id}`, { method: 'DELETE' });
  }

  async getPerson(id: string) {
    return this.req<PersonDetails>(`/moderation/people/${encodeURIComponent(id)}`);
  }

  async messagePerson(id: string, text: string) {
    return this.req<{ sent: true }>(`/moderation/people/${id}/message`, send('POST', { text }));
  }

  async messageOwner(robotId: string, text: string) {
    return this.req<{ sent: true }>(`/moderation/robots/${robotId}/message`, send('POST', { text }));
  }

  async signOutPerson(id: string) {
    return this.req<{ signedOut: true }>(`/moderation/people/${id}/sign-out`, send('POST'));
  }

  async getLog(before?: string) {
    return this.req<ModerationLogPage>(`/moderation/log${query({ before })}`);
  }

  async getSettings() {
    return this.req<SiteSettings>('/moderation/settings');
  }

  async saveSettings(settings: SiteSettings) {
    return this.req<SiteSettings>('/moderation/settings', send('PUT', settings));
  }

  async moderateRobotUser(
    robotId: string,
    data: {
      targetUserId: string;
      action: 'TIMEOUT' | 'BAN' | 'UNBAN';
      reason?: string;
      durationSec?: number;
    },
  ) {
    return this.req<{ id?: string; action?: string; userId?: string }>(`/moderation/robot/${robotId}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async removeChatMessages(data: { userId: string; robotId?: string }) {
    return this.req<{ removed: number }>('/moderation/chat/remove', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getModerationOverview(robotId?: string) {
    const qs = robotId ? `?robotId=${encodeURIComponent(robotId)}` : '';
    return this.req<{
      activeRestrictions: Array<{
        id: string;
        action: 'TIMEOUT' | 'BAN' | 'UNBAN';
        reason: string | null;
        expiresAt: string | null;
        robot: { id: string; name: string; slug: string };
        user: { id: string; username: string; displayName: string | null };
        moderator: { id: string; username: string } | null;
      }>;
      robots: Array<{
        id: string;
        name: string;
        slug: string;
        status: 'ONLINE' | 'OFFLINE' | 'BUSY' | 'MAINTENANCE';
        description: string | null;
        thumbnailUrl: string | null;
        visibility: 'PUBLIC' | 'UNLISTED' | 'PRIVATE';
        accessMode: 'OPEN' | 'PASSWORD' | 'LINK_ONLY' | 'ALLOWED_USERS';
        queueMode: 'FIRST_COME' | 'VOTING' | 'DISABLED';
        maxTurnTime: number;
        metadata: {
          access?: {
            video?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
            control?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
            chat?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
          };
          stream?: {
            targetBitrateKbps?: number;
            activeCameraId?: string;
            cameras?: RobotStreamCameraConfig[];
          };
        } | null;
        tags: string[];
        owner: { id: string; username: string; displayName: string | null };
      }>;
    }>(`/moderation/admin/overview${qs}`);
  }

  async getGlobalProfanityOverview() {
    return this.req<{
      total: number;
      byUser: Array<{ userId: string; count: number }>;
      byRobot: Array<{ robotId: string; robotName: string; robotSlug: string; count: number }>;
      events: Array<{
        ts: number;
        userId: string;
        username: string;
        content: string;
        robotId: string;
        robotName: string;
        robotSlug: string;
      }>;
    }>('/moderation/admin/profanity-overview');
  }

  async enqueueStaffRobotAction(
    robotId: string,
    data: { type: RobotActionType; durationSec?: number },
  ) {
    return this.req<{ id: string; type: string; createdAt: number; alreadyQueued?: boolean }>(
      `/moderation/admin/robot/${robotId}/actions`,
      { method: 'POST', body: JSON.stringify(data) },
    );
  }

  async getAdminRobotRecordingStatus(robotId: string) {
    return this.req<AdminRobotRecordingStatus>(`/moderation/admin/robot/${robotId}/recording`);
  }

  async startAdminRobotRecording(robotId: string) {
    return this.req<AdminRobotRecordingStatus>(`/moderation/admin/robot/${robotId}/recording/start`, {
      method: 'POST',
      body: '{}',
    });
  }

  async stopAdminRobotRecording(robotId: string) {
    return this.req<AdminRobotRecordingStatus>(`/moderation/admin/robot/${robotId}/recording/stop`, {
      method: 'POST',
      body: '{}',
    });
  }

  async listAdminRecordings() {
    return this.req<AdminRecordingFile[]>('/moderation/admin/recordings');
  }

  getAdminRecordingStreamUrl(recording: { fileName: string; playbackPath?: string } | string) {
    if (typeof recording !== 'string' && recording.playbackPath) {
      // The API returns the signed path including the /api/v1 prefix.
      return new URL(recording.playbackPath, this.baseUrl).toString();
    }
    const fileName = typeof recording === 'string' ? recording : recording.fileName;
    return `${this.baseUrl}/moderation/admin/recordings/${encodeURIComponent(fileName)}`;
  }
}
