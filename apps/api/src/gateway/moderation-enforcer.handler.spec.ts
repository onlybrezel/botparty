import { WS_EVENTS } from '@botparty/shared';
import type { WsClient } from './gateway-types';
import { createWsClient } from '../test/ws-client.fixture';
import { ModerationEnforcerHandler } from './moderation-enforcer.handler';

function build() {
  const saved = new Map<string, string>();
  const redis = {
    get: jest.fn().mockImplementation(async (key: string) => saved.get(key) ?? null),
    set: jest.fn().mockImplementation(async (key: string, value: string) => {
      saved.set(key, value);
      return 'OK';
    }),
  };
  const queueService = { leave: jest.fn().mockResolvedValue({ removed: true }) };
  const moderationService = { getActiveRestriction: jest.fn().mockResolvedValue(null) };
  const ctx = {
    clients: new Map<string, WsClient>(),
    currentDriver: jest.fn().mockReturnValue(null),
    finishTurn: jest.fn().mockResolvedValue(undefined),
    leaveRoom: jest.fn(),
    removeViewer: jest.fn().mockResolvedValue(undefined),
  };
  const handler = new ModerationEnforcerHandler(ctx, queueService, moderationService, redis);
  const connect = (id: string, userId: string, watchingRobotId = 'robot-1') => {
    const client = createWsClient({ id, userId, watchingRobotId, remoteIp: `203.0.113.${id}` });
    ctx.clients.set(id, client);
    return client;
  };
  return { handler, ctx, queueService, moderationService, connect };
}

describe('ModerationEnforcerHandler', () => {
  it('ignores other events and incomplete ones', async () => {
    const { handler, ctx, queueService } = build();
    await handler.enforce('robot-1', { event: WS_EVENTS.MOD_UNBAN, data: { userId: 'user-1' } });
    await handler.enforce('robot-1', { event: WS_EVENTS.MOD_BAN, data: null });
    expect(ctx.finishTurn).not.toHaveBeenCalled();
    expect(queueService.leave).not.toHaveBeenCalled();
  });

  it('ends the turn on a timeout but leaves the person in the room', async () => {
    const { handler, ctx, queueService, connect } = build();
    const client = connect('1', 'user-1');
    ctx.currentDriver.mockReturnValue('user-1');

    await handler.enforce('robot-1', { event: WS_EVENTS.MOD_TIMEOUT, data: { userId: 'user-1' } });

    expect(ctx.finishTurn).toHaveBeenCalledWith('robot-1', 'clear');
    expect(queueService.leave).toHaveBeenCalledWith('robot-1', 'user-1');
    expect(client.close).not.toHaveBeenCalled();
    expect(ctx.removeViewer).not.toHaveBeenCalled();
  });

  it('closes every connection of a banned user in this room and ends the video', async () => {
    const { handler, ctx, connect } = build();
    const tabs = [connect('1', 'user-1'), connect('2', 'user-1')];
    const others = [connect('3', 'user-2'), connect('4', 'user-1', 'robot-2')];

    await handler.enforce('robot-1', { event: WS_EVENTS.MOD_BAN, data: { userId: 'user-1' } });

    for (const tab of tabs) {
      expect(tab.send).toHaveBeenCalledWith(
        JSON.stringify({ event: WS_EVENTS.MOD_BAN, data: { userId: 'user-1' } }),
      );
      expect(ctx.leaveRoom).toHaveBeenCalledWith(tab);
      expect(tab.close).toHaveBeenCalledTimes(1);
    }
    for (const other of others) expect(other.close).not.toHaveBeenCalled();
    expect(ctx.removeViewer).toHaveBeenCalledWith('robot-1', 'user-1');
  });

  it('recognises a banned guest who reconnects with a new ID', async () => {
    const { handler, moderationService, queueService, connect } = build();
    connect('1', 'guest:old');
    await handler.enforce('robot-1', { event: WS_EVENTS.MOD_BAN, data: { userId: 'guest:old' } });
    expect(queueService.leave).not.toHaveBeenCalled();
    moderationService.getActiveRestriction.mockImplementation(async (_robotId: string, userId: string) =>
      userId === 'guest:old' ? { action: 'BAN' } : null,
    );

    await expect(handler.getRestriction('robot-1', 'guest:new', '203.0.113.1')).resolves.toEqual({ action: 'BAN' });
    await expect(handler.getRestriction('robot-1', 'guest:new', '203.0.113.2')).resolves.toBeNull();
    await expect(handler.getRestriction('robot-2', 'guest:new', '203.0.113.1')).resolves.toBeNull();
    await expect(handler.getRestriction('robot-1', 'user-2', '203.0.113.1')).resolves.toBeNull();
  });

  it('builds human-readable moderation system messages', () => {
    const { handler } = build();
    expect(handler.buildSystemMessage(WS_EVENTS.MOD_BAN, { username: 'julien' })).toBe(
      'julien has been banned from this room.',
    );
    expect(handler.buildSystemMessage(WS_EVENTS.MOD_UNBAN, { displayName: 'Julien', userId: 'user-1' })).toBe(
      'Julien has been unbanned.',
    );
    expect(handler.buildSystemMessage(WS_EVENTS.MOD_KICK, { userId: 'user-12345678' })).toBe(
      'user-123 was removed from the control queue.',
    );
    expect(handler.buildSystemMessage(WS_EVENTS.MOD_TIMEOUT, {
      username: 'julien',
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    })).toBe('julien was timed out for 5 minutes.');
    expect(handler.buildSystemMessage(WS_EVENTS.MOD_BAN, {})).toBeNull();
  });
});
