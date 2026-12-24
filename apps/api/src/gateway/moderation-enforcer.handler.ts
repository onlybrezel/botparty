import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { WS_EVENTS } from '@botparty/shared';
import type { ModerationService } from '../moderation/moderation.service';
import type { QueueService } from '../queue/queue.service';
import type { RedisService } from '../redis/redis.service';
import type { TurnEndReason, WsClient } from './gateway-types';
import type { Restriction } from './live-robots';

const GUEST_ADDRESS_TTL_SEC = 30 * 24 * 60 * 60;

export interface ModerationEnforcerContext {
  readonly clients: Map<string, WsClient>;
  currentDriver(robotId: string): string | null;
  finishTurn(robotId: string, reason: TurnEndReason): Promise<void>;
  leaveRoom(client: WsClient): void;
  removeViewer(robotId: string, userId: string): Promise<void>;
}

export class ModerationEnforcerHandler {
  private readonly logger = new Logger(ModerationEnforcerHandler.name);

  constructor(
    private readonly ctx: ModerationEnforcerContext,
    private readonly queueService: Pick<QueueService, 'leave'>,
    private readonly moderationService: Pick<ModerationService, 'getActiveRestriction'>,
    private readonly redis: Pick<RedisService, 'get' | 'set'>,
  ) {}

  /** A guest gets a new ID by clearing the browser data, so guests are also matched by address. */
  async getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null> {
    const restriction = await this.moderationService.getActiveRestriction(robotId, userId);
    if (restriction || !userId.startsWith('guest:') || !ip) return restriction;
    const knownGuestId = await this.redis.get(this.guestAddressKey(robotId, ip));
    return knownGuestId ? this.moderationService.getActiveRestriction(robotId, knownGuestId) : null;
  }

  async enforce(robotId: string, payload: { event?: string; data?: unknown }) {
    const { event } = payload;
    if (
      event !== WS_EVENTS.MOD_TIMEOUT &&
      event !== WS_EVENTS.MOD_KICK &&
      event !== WS_EVENTS.MOD_BAN
    ) {
      return;
    }

    const data =
      payload.data && typeof payload.data === 'object'
        ? (payload.data as Record<string, unknown>)
        : null;
    const targetUserId = typeof data?.['userId'] === 'string' ? data['userId'] : null;
    if (!targetUserId) return;

    if (this.ctx.currentDriver(robotId) === targetUserId) {
      await this.ctx.finishTurn(robotId, 'clear');
    }

    const targets = [...this.ctx.clients.values()].filter(
      (client) => client.watchingRobotId === robotId && client.userId === targetUserId,
    );
    if (targetUserId.startsWith('guest:')) {
      if (event !== WS_EVENTS.MOD_KICK) await this.rememberGuest(robotId, targetUserId, targets);
    } else {
      await this.queueService.leave(robotId, targetUserId).catch((error: unknown) => {
        this.logger.warn(
          `Failed to remove moderated user ${targetUserId} from robot ${robotId}: ${(error as Error).message}`,
        );
      });
    }

    if (event !== WS_EVENTS.MOD_BAN) return;
    for (const client of targets) {
      this.ctx.leaveRoom(client);
      client.send(JSON.stringify({ event, data }));
      client.close();
    }
    await this.ctx.removeViewer(robotId, targetUserId);
  }

  private async rememberGuest(robotId: string, guestId: string, clients: WsClient[]) {
    for (const { remoteIp } of clients) {
      if (!remoteIp || remoteIp === 'unknown') continue;
      await this.redis.set(this.guestAddressKey(robotId, remoteIp), guestId, 'EX', GUEST_ADDRESS_TTL_SEC);
    }
  }

  private guestAddressKey(robotId: string, ip: string) {
    const hash = createHash('sha256').update(`${robotId}:${ip}`).digest('hex');
    return `moderation:guest-address:${hash}`;
  }

  buildSystemMessage(event: string, data: unknown): string | null {
    const details =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null;
    if (!details) {
      return null;
    }

    const label = this.readTargetLabel(details);
    if (!label) {
      return null;
    }

    if (event === WS_EVENTS.MOD_BAN) {
      return `${label} has been banned from this room.`;
    }
    if (event === WS_EVENTS.MOD_UNBAN) {
      return `${label} has been unbanned.`;
    }
    if (event === WS_EVENTS.MOD_KICK) {
      return `${label} was removed from the control queue.`;
    }
    if (event === WS_EVENTS.MOD_TIMEOUT) {
      const expiresAt =
        typeof details['expiresAt'] === 'string' && details['expiresAt'].trim().length > 0
          ? Date.parse(details['expiresAt'])
          : Number.NaN;
      if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
        const totalMinutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));
        return `${label} was timed out for ${totalMinutes} minute${totalMinutes === 1 ? '' : 's'}.`;
      }
      return `${label} was timed out.`;
    }

    return null;
  }

  private readTargetLabel(details: Record<string, unknown>): string | null {
    const displayName = typeof details['displayName'] === 'string' ? details['displayName'].trim() : '';
    if (displayName) {
      return displayName;
    }

    const username = typeof details['username'] === 'string' ? details['username'].trim() : '';
    if (username) {
      return username;
    }

    const userId = typeof details['userId'] === 'string' ? details['userId'].trim() : '';
    return userId ? userId.slice(0, 8) : null;
  }
}
