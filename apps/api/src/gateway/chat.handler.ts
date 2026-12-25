import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { WS_EVENTS, LIMITS, chatMessageSchema } from '@botparty/shared';
import { isStaffRole } from '../common/robot-access';
import type { ModerationService } from '../moderation/moderation.service';
import type { RobotsService } from '../robots/robots.service';
import type { SiteSettingsService } from '../site/site-settings.service';
import type { CommandMetadata, WsClient } from './gateway-types';
import type { Restriction } from './live-robots';

type ChatRobots = Pick<RobotsService, 'appendChatMessage' | 'findByIdCached' | 'getAccessPolicy'>;
type ChatModeration = Pick<
  ModerationService,
  'containsForbiddenSymbols' | 'containsProfanity' | 'recordProfanityEvent' | 'sanitizeChatContent'
>;

const LONGEST_CHAT_PAUSE_MS = 60_000;

export interface ChatHandlerContext {
  broadcastToRoom(robotId: string, event: string, data: unknown, excludeClientId?: string): void;
  getOpenRobotClient(robotId: string): WsClient | undefined;
  sendToRobot(robotClient: WsClient, message: unknown): void;
  buildCommandMetadata(client: WsClient, robotId: string, ownerId?: string | null): CommandMetadata;
  getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null>;
  reserveChatMessage(actorId: string, clientMessageId: string): Promise<boolean>;
}

export class ChatHandler {
  private readonly logger = new Logger(ChatHandler.name);
  /** Last message of each viewer in rooms with a pause */
  private readonly lastMessages = new Map<string, { id: string; at: number }>();

  constructor(
    private readonly ctx: ChatHandlerContext,
    private readonly robotsService: ChatRobots,
    private readonly moderationService: ChatModeration,
    private readonly site: Pick<SiteSettingsService, 'current'>,
  ) {}

  async handle(client: WsClient, rawPayload: unknown): Promise<void> {
    const parsed = chatMessageSchema.safeParse(rawPayload);
    if (!parsed.success) {
      this.reject(client, rawPayload, `Messages must have 1 to ${LIMITS.MAX_CHAT_MESSAGE_LENGTH} characters`);
      return;
    }
    const data = parsed.data;
    try {
      const reason = await this.deliver(client, data);
      if (reason) this.reject(client, data, reason.message, reason.restriction);
    } catch (error) {
      this.logger.warn(`Chat message for ${data.robotId} failed: ${(error as Error).message}`);
      this.reject(client, data, 'Message not sent. Please try again.');
    }
  }

  /** Tells the sender which message nobody else received. */
  reject(client: WsClient, payload: unknown, message: string, restriction?: Restriction) {
    const clientMessageId =
      payload && typeof payload === 'object' && 'clientMessageId' in payload && typeof payload.clientMessageId === 'string'
        ? payload.clientMessageId
        : undefined;
    client.send(JSON.stringify({
      event: WS_EVENTS.ERROR,
      data: { code: 'CHAT_NOT_SENT', message, clientMessageId, restriction },
    }));
  }

  private async deliver(
    client: WsClient,
    data: { robotId: string; content: string; clientMessageId: string },
  ): Promise<{ message: string; restriction?: Restriction } | null> {
    if (client.watchingRobotId !== data.robotId || !client.userId) {
      return { message: 'Join the room before chatting' };
    }

    const robot = await this.robotsService.findByIdCached(data.robotId);
    const access = await this.robotsService.getAccessPolicy(data.robotId);
    if (access.chat === 'DISABLED' && client.userId !== robot.ownerId) {
      return { message: 'Chat is off for this robot' };
    }
    if (client.isGuest && !this.site.current.guestChat) {
      return { message: 'Sign in to write in the chat.' };
    }
    if (access.chat === 'AUTHENTICATED' && client.isGuest) {
      return { message: 'Please sign in to chat in this room' };
    }
    const restriction = await this.ctx.getRestriction(data.robotId, client.userId, client.remoteIp);
    if (restriction) return { message: 'You are restricted in this room', restriction };

    const { sanitized, hasIllegalChars } = this.moderationService.sanitizeChatContent(data.content);
    if (!sanitized) return { message: 'Message is empty' };
    if (hasIllegalChars) return { message: 'Message contains invalid characters' };
    if (
      this.moderationService.containsForbiddenSymbols(sanitized)
      || this.moderationService.containsProfanity(sanitized)
    ) {
      this.moderationService
        .recordProfanityEvent({
          robotId: data.robotId,
          userId: client.userId,
          username: client.username ?? 'unknown',
          content: sanitized,
        })
        .catch((error: unknown) => {
          this.logger.warn(`Failed to record blocked message: ${(error as Error).message}`);
        });
      return { message: 'Message blocked by the chat filter' };
    }

    const now = Date.now();
    const rateMs = isStaffRole(client.role) ? LIMITS.CHAT_RATE_LIMIT_ADMIN_MS : LIMITS.CHAT_RATE_LIMIT_MS;
    if (client.lastChatAt && now - client.lastChatAt < rateMs) {
      return { message: 'You are writing too fast. Message not sent.' };
    }
    if (access.chatPauseSec > 0 && client.userId !== robot.ownerId && !isStaffRole(client.role)) {
      const key = `${data.robotId}:${client.userId}`;
      const last = this.lastMessages.get(key);
      // Sent again after a lost connection, it was already delivered.
      if (last?.id === data.clientMessageId) return null;
      const waitSec = last ? Math.ceil((last.at - now) / 1000 + access.chatPauseSec) : 0;
      if (waitSec > 0) {
        return { message: `Wait ${waitSec} more second${waitSec === 1 ? '' : 's'} before your next message.` };
      }
      this.rememberMessage(key, { id: data.clientMessageId, at: now });
    }
    client.lastChatAt = now;
    // A repeated message was already delivered.
    if (!(await this.ctx.reserveChatMessage(client.userId, data.clientMessageId))) return null;

    this.ctx.broadcastToRoom(data.robotId, WS_EVENTS.CHAT_MESSAGE, {
      userId: client.userId,
      username: client.username,
      content: sanitized,
      timestamp: now,
      clientMessageId: data.clientMessageId,
    });

    void this.robotsService.appendChatMessage(data.robotId, client.userId, sanitized, now, data.clientMessageId).catch((err) => {
      this.logger.warn(`Failed to persist chat message for ${data.robotId}: ${String(err)}`);
    });

    const robotClient = this.ctx.getOpenRobotClient(data.robotId);
    if (robotClient) {
      this.ctx.sendToRobot(robotClient, {
        event: WS_EVENTS.CONTROL_COMMAND,
        data: {
          commandId: randomUUID(),
          command: 'chat',
          value: { message: sanitized, sender: client.username, anonymous: Boolean(client.isGuest) },
          metadata: this.ctx.buildCommandMetadata(client, data.robotId, robot.ownerId),
          timestamp: now,
        },
      });
    }
    return null;
  }

  private rememberMessage(key: string, message: { id: string; at: number }) {
    if (this.lastMessages.size >= 1_000) {
      for (const [other, { at }] of this.lastMessages) {
        if (message.at - at > LONGEST_CHAT_PAUSE_MS) this.lastMessages.delete(other);
      }
    }
    this.lastMessages.set(key, message);
  }
}
