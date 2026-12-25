import { WS_EVENTS } from '@botparty/shared';
import { RedisPubSubHandler, type RedisPubSubContext } from './redis-pubsub.handler';

describe('RedisPubSubHandler', () => {
  let duplicateClient: {
    connect: jest.Mock;
    on: jest.Mock;
    psubscribe: jest.Mock;
    quit: jest.Mock;
  };
  let redis: { duplicate: jest.Mock };
  let queueService: { getQueue: jest.Mock };
  let ctx: { [Name in keyof RedisPubSubContext]: jest.Mock };
  let handler: RedisPubSubHandler;

  beforeEach(() => {
    duplicateClient = {
      connect: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      psubscribe: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue('OK'),
    };
    redis = {
      duplicate: jest.fn().mockReturnValue(duplicateClient),
    };
    queueService = {
      getQueue: jest.fn().mockResolvedValue([{ userId: 'user-1', user: { username: 'pilot' } }]),
    };
    ctx = {
      syncTurn: jest.fn().mockResolvedValue(undefined),
      broadcastToRoom: jest.fn(),
      enforceModerationEvent: jest.fn().mockResolvedValue(undefined),
      buildModerationSystemMessage: jest.fn().mockReturnValue(null),
      announceShutdown: jest.fn(),
    };
    handler = new RedisPubSubHandler(redis, queueService, ctx);
  });

  it('subscribes to gateway relay channels and shuts down cleanly', async () => {
    await handler.start();

    expect(redis.duplicate).toHaveBeenCalledTimes(1);
    expect(redis.duplicate).toHaveBeenCalledWith({ lazyConnect: true });
    expect(duplicateClient.connect).toHaveBeenCalledTimes(1);
    expect(duplicateClient.on).toHaveBeenCalledWith('pmessage', expect.any(Function));
    expect(duplicateClient.psubscribe).toHaveBeenCalledWith(
      'queue:*',
      'ws:moderation:*',
      'ws:system:shutdown',
    );

    await handler.stop();

    expect(duplicateClient.quit).toHaveBeenCalledTimes(1);
  });

  it('syncs queue state from Redis events', async () => {
    const internal = handler;
    await internal.handlePublishedMessage('queue:robot-1', JSON.stringify({ type: 'join' }));

    expect(queueService.getQueue).toHaveBeenCalledWith('robot-1');
    expect(ctx.syncTurn).toHaveBeenCalledWith('robot-1');
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', WS_EVENTS.QUEUE_UPDATE, {
      queue: [{ userId: 'user-1', user: { username: 'pilot' } }],
    });
  });

  it('broadcasts moderation events and derived system chat messages', async () => {
    ctx.buildModerationSystemMessage.mockReturnValue('pilot was timed out.');

    await handler.handlePublishedMessage(
      'ws:moderation:robot-1',
      JSON.stringify({ event: WS_EVENTS.MOD_TIMEOUT, data: { userId: 'user-1' } }),
    );

    expect(ctx.enforceModerationEvent).toHaveBeenCalledWith('robot-1', {
      event: WS_EVENTS.MOD_TIMEOUT,
      data: { userId: 'user-1' },
    });
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', WS_EVENTS.MOD_TIMEOUT, { userId: 'user-1' });
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith(
      'robot-1',
      WS_EVENTS.CHAT_SYSTEM,
      expect.objectContaining({ message: 'pilot was timed out.' }),
    );
  });

  it('passes on the announcement of an update', async () => {
    const data = { message: 'Back soon', reason: 'update', retryAfterMs: 25_000 };
    await handler.handlePublishedMessage('ws:system:shutdown', JSON.stringify({ event: 'server:shutdown', data }));
    await handler.handlePublishedMessage('ws:system:shutdown', 'not json');
    expect(ctx.announceShutdown.mock.calls).toEqual([[data]]);
  });

  it('ignores malformed moderation events', async () => {
    await handler.handlePublishedMessage('ws:moderation:robot-1', 'not json');
    await handler.handlePublishedMessage('ws:moderation:robot-1', '{"data":{}}');
    expect(ctx.enforceModerationEvent).not.toHaveBeenCalled();
  });
});
