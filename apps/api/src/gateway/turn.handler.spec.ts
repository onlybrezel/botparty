import { TurnHandler } from './turn.handler';
import type { ActiveTurn } from './gateway-types';

const ROBOT = {
  id: 'robot-1',
  name: 'Rover',
  slug: 'rover',
  ownerId: 'owner',
  owner: { username: 'julien' },
  queueMode: 'FIRST_COME',
  status: 'ONLINE',
  maxTurnTime: 60_000,
};

function build() {
  const queue: string[] = [];
  const present = new Set<string>();
  const state = { connected: true, stopped: false };
  const turns = new Map<string, ActiveTurn>();
  const ctx = {
    turns,
    isRobotConnected: jest.fn(() => state.connected),
    isStopped: jest.fn(() => state.stopped),
    isInRoom: jest.fn((_robotId: string, userId: string) => present.has(userId)),
    getRestriction: jest.fn().mockResolvedValue(null),
    viewerCount: jest.fn(() => 3),
    broadcastToRoom: jest.fn(),
    sendRobotStop: jest.fn(),
  };
  const robots = {
    findById: jest.fn().mockImplementation(async () => ({ ...ROBOT })),
    getAccessPolicy: jest.fn().mockResolvedValue({ control: 'ALL' }),
    updateStatus: jest.fn().mockResolvedValue(undefined),
  };
  let sessionNumber = 0;
  const sessions = {
    create: jest.fn().mockImplementation(async () => ({ id: `session-${(sessionNumber += 1)}` })),
    end: jest.fn().mockResolvedValue(undefined),
    findActiveForTurnRecovery: jest.fn().mockResolvedValue(null),
  };
  const queueService = {
    getQueue: jest.fn().mockImplementation(async () =>
      queue.map((userId) => ({ userId, user: { username: `name-${userId}`, displayName: null } })),
    ),
    leave: jest.fn().mockImplementation(async (_robotId: string, userId: string) => {
      const index = queue.indexOf(userId);
      if (index >= 0) queue.splice(index, 1);
      return { removed: index >= 0 };
    }),
    listQueuedRobotIds: jest.fn().mockImplementation(async () => (queue.length ? ['robot-1'] : [])),
  };
  const notifications = { publishSafely: jest.fn().mockResolvedValue(null) };
  const handler = new TurnHandler(ctx, robots, sessions, queueService, notifications);
  return { handler, ctx, state, queue, present, turns, robots, sessions, queueService, notifications };
}

describe('TurnHandler', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('gives the first person in the queue a turn and tells the room and the next person', async () => {
    const { handler, ctx, queue, turns, robots, notifications } = build();
    queue.push('user-1', 'user-2');

    await handler.sync('robot-1');

    const start = {
      sessionId: 'session-1',
      userId: 'user-1',
      username: 'name-user-1',
      expiresAt: Date.now() + 60_000,
      durationMs: 60_000,
    };
    expect(turns.get('robot-1')?.userId).toBe('user-1');
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', 'session:start', start);
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', 'queue:turn-start', start);
    expect(robots.updateStatus).toHaveBeenCalledWith('robot-1', 'BUSY');
    expect(notifications.publishSafely).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', kind: 'TURN_NOW', actionUrl: '/robot/julien/rover' }),
    );
    expect(notifications.publishSafely).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-2', kind: 'TURN_SOON', actionUrl: '/robot/julien/rover' }),
    );
    handler.shutdown();
  });

  it('starts only one session when many updates arrive at once', async () => {
    const { handler, queue, sessions } = build();
    queue.push('user-1');

    await Promise.all([handler.sync('robot-1'), handler.sync('robot-1'), handler.sync('robot-1')]);

    expect(sessions.create).toHaveBeenCalledTimes(1);
    handler.shutdown();
  });

  it('stops the robot, saves the statistics and hands over when the time is up', async () => {
    const { handler, ctx, queue, turns, sessions, queueService } = build();
    queue.push('user-1', 'user-2');
    await handler.sync('robot-1');
    const turn = turns.get('robot-1');
    if (turn) turn.commands = 7;

    await jest.advanceTimersByTimeAsync(60_000);

    expect(ctx.sendRobotStop).toHaveBeenCalledWith('robot-1', 'Turn ended: timeout');
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', 'session:end', {
      sessionId: 'session-1',
      userId: 'user-1',
    });
    expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', 'queue:turn-end', {
      userId: 'user-1',
      reason: 'timeout',
    });
    expect(sessions.end).toHaveBeenCalledWith('session-1', { totalCommands: 7, peakViewers: 3 });
    expect(queueService.leave).toHaveBeenCalledWith('robot-1', 'user-1');

    await handler.sync('robot-1');
    expect(turns.get('robot-1')?.userId).toBe('user-2');
    handler.shutdown();
  });

  describe('a driver nobody waits for', () => {
    async function drive(userId = 'user-1') {
      const built = build();
      built.queue.push(userId);
      built.present.add(userId);
      await built.handler.sync('robot-1');
      return built;
    }

    it('keeps driving in the same session, without a new start or notification', async () => {
      const { handler, ctx, turns, sessions, notifications, robots } = await drive();
      const turn = turns.get('robot-1');
      if (turn) turn.commands = 4;
      ctx.broadcastToRoom.mockClear();
      ctx.viewerCount.mockReturnValue(8);

      await jest.advanceTimersByTimeAsync(60_000);

      expect(ctx.broadcastToRoom.mock.calls).toEqual([
        ['robot-1', 'queue:turn-start', {
          sessionId: 'session-1',
          userId: 'user-1',
          username: 'name-user-1',
          expiresAt: Date.now() + 60_000,
          durationMs: 60_000,
        }],
      ]);
      expect(ctx.sendRobotStop).not.toHaveBeenCalled();
      expect(notifications.publishSafely).toHaveBeenCalledTimes(1);
      expect(robots.updateStatus).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(60_000);
      await handler.finish('robot-1', 'clear');
      expect(sessions.create).toHaveBeenCalledTimes(1);
      expect(sessions.end.mock.calls).toEqual([['session-1', { totalCommands: 4, peakViewers: 8 }]]);
    });

    it('hands over at the end of the running time once somebody joins', async () => {
      const { handler, queue, turns, ctx } = await drive();
      await jest.advanceTimersByTimeAsync(70_000);
      queue.push('user-2');
      await handler.sync('robot-1');
      await jest.advanceTimersByTimeAsync(49_000);
      expect(turns.get('robot-1')?.userId).toBe('user-1');

      await jest.advanceTimersByTimeAsync(1_000);

      expect(ctx.broadcastToRoom).toHaveBeenCalledWith('robot-1', 'queue:turn-end', { userId: 'user-1', reason: 'timeout' });
      expect(queue).toEqual(['user-2']);
      handler.shutdown();
    });

    it.each<[string, (built: Awaited<ReturnType<typeof drive>>) => void]>([
      ['the driver left the room', ({ present }) => present.clear()],
      ['the robot is offline', ({ state }) => { state.connected = false; }],
      ['the robot is stopped', ({ state }) => { state.stopped = true; }],
      ['the driver is banned', ({ ctx }) => ctx.getRestriction.mockResolvedValue({ action: 'BAN' })],
      ['driving was switched off', ({ robots }) => robots.getAccessPolicy.mockResolvedValue({ control: 'DISABLED' })],
      ['the queue was switched off', ({ robots }) => robots.findById.mockResolvedValue({ ...ROBOT, queueMode: 'DISABLED' })],
      ['the robot is in maintenance', ({ robots }) => robots.findById.mockResolvedValue({ ...ROBOT, status: 'MAINTENANCE' })],
      ['the driver is no longer in the queue', ({ queue }) => queue.splice(0)],
      ['the check fails', ({ queueService }) => queueService.getQueue.mockRejectedValueOnce(new Error('offline'))],
    ])('does not go on when %s', async (_name, change) => {
      const built = await drive();
      change(built);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(built.turns.has('robot-1')).toBe(false);
      expect(built.ctx.sendRobotStop).toHaveBeenCalledWith('robot-1', 'Turn ended: timeout');
      expect(built.sessions.end).toHaveBeenCalledTimes(1);
      built.handler.shutdown();
    });

    it('lets owners go on although others may not drive', async () => {
      const { handler, robots, turns } = await drive('owner');
      robots.getAccessPolicy.mockResolvedValue({ control: 'DISABLED' });
      await jest.advanceTimersByTimeAsync(60_000);
      expect(turns.get('robot-1')?.expiresAt).toBe(Date.now() + 60_000);
      handler.shutdown();
    });

    it('stays ended when the emergency stop comes during the check', async () => {
      const { handler, ctx, turns, queueService } = await drive();
      let answer: (queue: unknown) => void = () => undefined;
      queueService.getQueue.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      await jest.advanceTimersByTimeAsync(60_000);
      await handler.finish('robot-1', 'emergency-stop');
      ctx.broadcastToRoom.mockClear();

      answer([{ userId: 'user-1', user: { username: 'name-user-1', displayName: null } }]);
      await jest.advanceTimersByTimeAsync(120_000);

      expect(turns.has('robot-1')).toBe(false);
      expect(ctx.broadcastToRoom).not.toHaveBeenCalled();
    });
  });

  it('takes the right to drive away before anything else happens', async () => {
    const { handler, ctx, queue, turns } = build();
    queue.push('user-1');
    await handler.sync('robot-1');
    ctx.sendRobotStop.mockImplementation(() => expect(turns.has('robot-1')).toBe(false));

    await handler.finish('robot-1', 'emergency-stop');

    expect(ctx.sendRobotStop).toHaveBeenCalledTimes(1);
    expect(queue).toEqual([]);
    await handler.finish('robot-1', 'clear');
    expect(ctx.sendRobotStop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the queue is switched off', { queueMode: 'DISABLED' }, {}],
    ['the robot is in maintenance', { status: 'MAINTENANCE' }, {}],
    ['the robot is gone', {}, { connected: false }],
    ['the emergency stop is active', {}, { stopped: true }],
  ])('ends the turn and starts no other while %s', async (_reason, robot, live) => {
    const { handler, ctx, queue, robots, state, turns } = build();
    queue.push('user-1');
    await handler.sync('robot-1');
    robots.findById.mockResolvedValue({ ...ROBOT, ...robot });
    Object.assign(state, live);

    await handler.sync('robot-1');

    expect(turns.has('robot-1')).toBe(false);
    expect(ctx.sendRobotStop).toHaveBeenCalledWith('robot-1', 'Turn ended: clear');
  });

  it('continues an open session after a server restart and closes a foreign one', async () => {
    const { handler, queue, sessions, turns } = build();
    queue.push('user-1');
    const startedAt = new Date(Date.now() - 20_000);
    sessions.findActiveForTurnRecovery.mockResolvedValue({ id: 'old', userId: 'user-1', startedAt });

    await handler.sync('robot-1');

    expect(sessions.create).not.toHaveBeenCalled();
    expect(turns.get('robot-1')).toEqual(
      expect.objectContaining({ sessionId: 'old', expiresAt: startedAt.getTime() + 60_000 }),
    );
    handler.shutdown();

    const other = build();
    other.queue.push('user-2');
    other.sessions.findActiveForTurnRecovery.mockResolvedValue({ id: 'old', userId: 'user-1', startedAt });
    await other.handler.sync('robot-1');
    expect(other.sessions.end).toHaveBeenCalledWith('old', undefined);
    expect(other.turns.get('robot-1')?.sessionId).toBe('session-1');
    other.handler.shutdown();
  });

  it('removes people from the queue about 10 seconds after they left the page', async () => {
    const { handler, queue, present, state } = build();
    state.connected = false;
    queue.push('user-1', 'user-2');
    present.add('user-1');

    // Right after a server start nobody is removed.
    await handler.reconcile();
    await jest.advanceTimersByTimeAsync(29_000);
    await handler.reconcile();
    expect(queue).toEqual(['user-1', 'user-2']);

    await jest.advanceTimersByTimeAsync(1_000);
    await handler.reconcile();
    await jest.advanceTimersByTimeAsync(5_000);
    await handler.reconcile();
    expect(queue).toEqual(['user-1', 'user-2']);
    await jest.advanceTimersByTimeAsync(5_000);
    await handler.reconcile();
    expect(queue).toEqual(['user-1']);
  });

  it('forgets a short absence', async () => {
    const { handler, queue, present, state } = build();
    state.connected = false;
    queue.push('user-1');
    await jest.advanceTimersByTimeAsync(30_000);
    await handler.reconcile();
    present.add('user-1');
    await jest.advanceTimersByTimeAsync(5_000);
    await handler.reconcile();
    present.delete('user-1');
    await jest.advanceTimersByTimeAsync(5_000);
    await handler.reconcile();
    expect(queue).toEqual(['user-1']);
  });

  it('repairs a missed queue update', async () => {
    const { handler, queue, present, turns } = build();
    queue.push('user-1');
    present.add('user-1');
    await handler.reconcile();
    expect(turns.get('robot-1')?.userId).toBe('user-1');
    handler.shutdown();
  });
});
