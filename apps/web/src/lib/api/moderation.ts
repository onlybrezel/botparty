import type { RobotStreamCameraConfig } from '@botparty/shared';
import type {
  AdminRecordingFile,
  AdminRobotRecordingStatus,
  RobotActionType,
} from '../api-types';
import type { RequestFn } from './types';

export class ModerationApi {
  constructor(
    private readonly req: RequestFn,
    private readonly baseUrl: string,
  ) {}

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
