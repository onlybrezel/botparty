import { Logger } from '@nestjs/common';
import { WS_EVENTS } from '@botparty/shared';
import type { QueueService } from '../queue/queue.service';
import { isRecord, parseJsonRecord } from '../common/json-value';

type RedisModerationPayload = { event: string; data?: unknown };

// ./ops.sh update writes here before it replaces the containers.
const SHUTDOWN_CHANNEL = 'ws:system:shutdown';
const CHANNEL_PATTERNS = ['queue:*', 'ws:moderation:*', SHUTDOWN_CHANNEL] as const;

interface PubSubSubscriber {
  connect(): Promise<void>;
  on(event: 'pmessage', listener: (pattern: string, channel: string, message: string) => void): unknown;
  psubscribe(...patterns: string[]): Promise<unknown>;
  quit(): Promise<unknown>;
}

interface PubSubRedis {
  duplicate(options: { lazyConnect: true }): PubSubSubscriber;
}

export interface RedisPubSubContext {
  syncTurn(robotId: string): Promise<void>;
  broadcastToRoom(robotId: string, event: string, data: unknown): void;
  enforceModerationEvent(robotId: string, payload: RedisModerationPayload): Promise<void>;
  buildModerationSystemMessage(event: string, data: unknown): string | null;
  announceShutdown(notice: Record<string, unknown>): void;
}

export class RedisPubSubHandler {
  private readonly logger = new Logger(RedisPubSubHandler.name);
  private subscriber: PubSubSubscriber | null = null;

  constructor(
    private readonly redis: PubSubRedis,
    private readonly queueService: Pick<QueueService, 'getQueue'>,
    private readonly ctx: RedisPubSubContext,
  ) {}

  async start(): Promise<void> {
    if (this.subscriber) {
      return;
    }

    const subscriber = this.redis.duplicate({ lazyConnect: true });
    this.subscriber = subscriber;

    subscriber.on('pmessage', (_pattern, channel, message) => {
      void this.handlePublishedMessage(channel, message).catch((error) => {
        this.logger.warn(`Redis pub/sub message failed on ${channel}: ${(error as Error).message}`);
      });
    });

    await subscriber.connect();
    await subscriber.psubscribe(...CHANNEL_PATTERNS);
  }

  async stop(): Promise<void> {
    const subscriber = this.subscriber;
    this.subscriber = null;
    if (!subscriber) {
      return;
    }

    await subscriber.quit();
  }

  async handlePublishedMessage(channel: string, message: string): Promise<void> {
    if (channel === SHUTDOWN_CHANNEL) {
      const notice = parseJsonRecord(message)?.['data'];
      if (isRecord(notice)) this.ctx.announceShutdown(notice);
      return;
    }

    if (channel.startsWith('queue:')) {
      await this.handleQueueMessage(channel.slice('queue:'.length));
      return;
    }

    if (channel.startsWith('ws:moderation:')) {
      await this.handleModerationMessage(channel.slice('ws:moderation:'.length), message);
    }
  }

  private async handleQueueMessage(robotId: string): Promise<void> {
    if (!robotId) {
      return;
    }

    try {
      await this.ctx.syncTurn(robotId);
      const queue = await this.queueService.getQueue(robotId);
      this.ctx.broadcastToRoom(robotId, WS_EVENTS.QUEUE_UPDATE, { queue });
    } catch (err) {
      this.logger.warn(`Failed to broadcast queue update for ${robotId}: ${(err as Error).message}`);
    }
  }

  private async handleModerationMessage(robotId: string, message: string): Promise<void> {
    if (!robotId) {
      return;
    }

    try {
      const parsed = parseJsonRecord(message);
      if (!parsed || typeof parsed['event'] !== 'string') {
        return;
      }
      const payload: RedisModerationPayload = { event: parsed['event'], data: parsed['data'] };

      await this.ctx.enforceModerationEvent(robotId, payload);
      this.ctx.broadcastToRoom(robotId, payload.event, payload.data ?? {});

      const systemMessage = this.ctx.buildModerationSystemMessage(payload.event, payload.data);
      if (systemMessage) {
        this.ctx.broadcastToRoom(robotId, WS_EVENTS.CHAT_SYSTEM, {
          message: systemMessage,
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      this.logger.warn(`Failed to process moderation event for ${robotId}: ${(err as Error).message}`);
    }
  }
}
