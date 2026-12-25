import { createRobotWsEventHandler } from './robot-view-ws-events';
import { api } from '@/lib/api';
import { pushToast } from '@/lib/toast';
import { RobotStatus } from '@botparty/shared';
import type { ActiveSessionState, ChatMsg, EmergencyStop, QueueEntry, Restriction, Viewer } from './types';

const NOW = 1_700_000_000_000;

function turnOf(userId: string): ActiveSessionState {
  return { sessionId: `session-${userId}`, userId, username: userId, expiresAt: null };
}

vi.mock('@/lib/api', () => ({
  api: {
    restoreSession: vi.fn().mockResolvedValue(undefined),
    syncTokenFromStore: vi.fn(),
  },
}));

vi.mock('@/lib/toast', () => ({
  pushToast: vi.fn(),
}));

function stateSetter<T>(initial: T) {
  let value = initial;
  const set = vi.fn((next: T | ((current: T) => T)) => {
    value = typeof next === 'function' ? (next as (current: T) => T)(value) : next;
  });
  return { set, get: () => value };
}

function buildHandler() {
  const states = {
    viewers: stateSetter<Viewer[]>([]),
    messages: stateSetter<ChatMsg[]>([]),
    historyCursor: stateSetter<number | null>(null),
    historyHasMore: stateSetter(false),
    queue: stateSetter<QueueEntry[]>([]),
    turn: stateSetter<ActiveSessionState | null>(null),
    restriction: stateSetter<Restriction | null>(null),
    robotStatus: stateSetter<RobotStatus>(RobotStatus.ONLINE),
    emergencyStop: stateSetter<EmergencyStop | null>(null),
    recording: stateSetter(false),
  };
  const ws = new WebSocket('ws://localhost');
  vi.spyOn(ws, 'close').mockImplementation(() => undefined);
  const reconnectRetryAfterRef = { current: null as number | null };
  const onOwnTurnEnded = vi.fn();
  const onAccessLost = vi.fn();
  const onJoined = vi.fn();
  const onChatRemoved = vi.fn();

  const handler = createRobotWsEventHandler({
    currentViewerId: 'user-1',
    wsRef: { current: ws },
    reconnectRetryAfterRef,
    lastErrorToastRef: { current: null },
    onOwnTurnEnded,
    onAccessLost,
    onJoined,
    onChatRemoved,
    setViewers: states.viewers.set,
    setMessages: states.messages.set,
    setChatHistoryCursor: states.historyCursor.set,
    setChatHistoryHasMore: states.historyHasMore.set,
    setQueue: states.queue.set,
    setActiveSession: states.turn.set,
    setRestriction: states.restriction.set,
    setRobotStatus: states.robotStatus.set,
    setEmergencyStop: states.emergencyStop.set,
    setRecording: states.recording.set,
  });
  return { handler, states, ws, reconnectRetryAfterRef, onOwnTurnEnded, onAccessLost, onJoined, onChatRemoved };
}

describe('createRobotWsEventHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.restoreSession).mockResolvedValue(true);
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lifts a ban after joining but keeps a mute, and passes removed chat on', () => {
    const { handler, states, onJoined, onChatRemoved } = buildHandler();
    handler('mod:ban', { userId: 'user-1', expiresAt: null });
    expect(states.restriction.get()?.action).toBe('BAN');
    handler('room:join', { ok: true });
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(states.restriction.get()).toBeNull();

    handler('mod:timeout', { userId: 'user-1', expiresAt: null });
    handler('room:join', { ok: true });
    expect(states.restriction.get()?.action).toBe('TIMEOUT');

    const said = (userId: string): ChatMsg => ({ userId, username: userId, content: 'hi', timestamp: NOW });
    handler('chat:removed', { userId: 'user-2' });
    expect([said('user-1'), said('user-2')].map((message) => onChatRemoved.mock.lastCall?.[0](message))).toEqual([false, true]);
  });

  it('finds the one removed message by its ID, the ID of the sender or its time', () => {
    const { handler, onChatRemoved } = buildHandler();
    const message = { userId: 'user-2', username: 'Bob', content: 'hi', timestamp: NOW };
    handler('chat:message-removed', { id: 'm1', userId: 'user-2', clientMessageId: 'c1', timestamp: NOW });
    const isRemoved = onChatRemoved.mock.lastCall?.[0] as (message: ChatMsg) => boolean;
    expect(isRemoved({ ...message, id: 'm1' })).toBe(true);
    expect(isRemoved({ ...message, id: 'm2' })).toBe(false);
    expect(isRemoved({ ...message, clientMessageId: 'c1', timestamp: NOW + 5 })).toBe(true);
    expect(isRemoved({ ...message, clientMessageId: 'c2' })).toBe(false);
    expect(isRemoved(message)).toBe(true);
    expect(isRemoved({ ...message, timestamp: NOW + 5 })).toBe(false);
    expect(isRemoved({ ...message, userId: 'user-1' })).toBe(false);
  });

  it('takes emergency stop, recording and the running turn from the join reply', () => {
    const { handler, states } = buildHandler();
    handler('room:join', {
      ok: true,
      viewerCount: 3,
      protocolVersion: 1,
      emergencyStop: { by: 'alice', at: NOW - 5000 },
      recording: true,
      turn: { sessionId: 's1', userId: 'user-2', username: 'Bob', expiresAt: NOW + 30_000 },
    });
    expect(states.emergencyStop.get()).toEqual({ by: 'alice', at: NOW - 5000 });
    expect(states.recording.get()).toBe(true);
    expect(states.turn.get()).toEqual({
      sessionId: 's1',
      userId: 'user-2',
      username: 'Bob',
      expiresAt: NOW + 30_000,
    });

    handler('room:join', { ok: false });
    expect(states.recording.get()).toBe(true);
    handler('room:join', { ok: true, status: 'OFFLINE', emergencyStop: null });
    expect(states.robotStatus.get()).toBe('OFFLINE');
    expect(states.emergencyStop.get()).toBeNull();
    expect(states.recording.get()).toBe(false);
    expect(states.turn.get()).toBeNull();
  });

  it('follows emergency stop, reset and recording', () => {
    const { handler, states } = buildHandler();
    handler('robot:emergency-stopped', { robotId: 'r', by: 'alice', at: NOW });
    expect(states.emergencyStop.get()).toEqual({ by: 'alice', at: NOW });
    handler('robot:emergency-reset', { robotId: 'r' });
    expect(states.emergencyStop.get()).toBeNull();
    handler('robot:emergency-stopped', { robotId: 'r', by: null });
    expect(states.emergencyStop.get()?.by).toBe('someone');
    handler('robot:recording', { robotId: 'r', active: true });
    expect(states.recording.get()).toBe(true);
  });

  it('maintains the viewer list without duplicates', () => {
    const { handler, states } = buildHandler();
    const existing = { userId: 'existing', username: 'Existing' };
    handler('presence:update', { viewers: [existing, { broken: true }] });
    expect(states.viewers.get()).toEqual([existing]);
    handler('presence:join', existing);
    handler('presence:join', { userId: 5 });
    expect(states.viewers.get()).toHaveLength(1);
    handler('presence:join', { userId: 'new', username: 'New' });
    handler('presence:leave', { userId: 'existing' });
    expect(states.viewers.get()).toEqual([{ userId: 'new', username: 'New' }]);
    handler('presence:update', {});
    expect(states.viewers.get()).toEqual([]);
  });

  it('merges live, historical, and system chat messages', () => {
    const { handler, states } = buildHandler();
    const bob = { userId: 'user-2', username: 'Bob' };
    handler('chat:message', { ...bob, content: 'older', timestamp: 100, historical: true });
    handler('chat:message', { ...bob, content: 'oldest', timestamp: 50, historical: true });
    handler('chat:message', { ...bob, content: 'now', timestamp: 'invalid' });
    handler('chat:message', { ...bob });
    handler('chat:system', { message: 'Ready', timestamp: Number.NaN });
    handler('chat:system', {});

    expect(states.messages.get()).toHaveLength(4);
    expect(states.historyCursor.get()).toBe(50);
    // Two old messages are everything there is.
    expect(states.historyHasMore.get()).toBe(false);
    for (let index = 0; index < 23; index += 1) {
      handler('chat:message', { ...bob, content: `m${index}`, timestamp: 200 + index, historical: true });
    }
    expect(states.historyHasMore.get()).toBe(true);
    expect(states.messages.get().at(-1)).toEqual(
      expect.objectContaining({ userId: 'system', isSystem: true }),
    );
  });

  it('confirms a sent message and marks a rejected one', () => {
    const { handler, states } = buildHandler();
    const own = { userId: 'user-1', username: 'Alice', timestamp: NOW };
    states.messages.set([
      { ...own, content: 'hello', clientMessageId: 'm1', delivery: 'sending' },
      { ...own, content: 'spam', clientMessageId: 'm2', delivery: 'sending' },
    ]);
    handler('chat:message', { ...own, content: 'hello', clientMessageId: 'm1' });
    handler('error', {
      code: 'CHAT_NOT_SENT',
      message: 'You are writing too fast. Message not sent.',
      clientMessageId: 'm2',
    });
    handler('error', { code: 'CHAT_NOT_SENT', message: 'Message is empty' });
    expect(states.messages.get().map((entry) => entry.delivery)).toEqual(['sent', 'failed']);
    expect(pushToast).toHaveBeenCalledWith(
      'You are writing too fast. Message not sent.',
      'error',
      undefined,
    );
  });

  it('reads the queue and turns with number, text and missing times', () => {
    const { handler, states } = buildHandler();
    handler('queue:update', { queue: [{ userId: 'user-2', position: 2 }, null, { userId: 'x' }] });
    expect(states.queue.get()).toHaveLength(1);
    handler('queue:update', {});
    expect(states.queue.get()).toEqual([]);

    handler('session:start', { sessionId: 's', userId: 'user-1', username: 'Alice', expiresAt: NOW });
    expect(states.turn.get()).toEqual({ sessionId: 's', userId: 'user-1', username: 'Alice', expiresAt: NOW });
    handler('queue:turn-start', { userId: 'abcdefghijk', expiresAt: '2026-07-17T16:00:00.000Z' });
    expect(states.turn.get()).toEqual({
      sessionId: 'session-abcdefghijk',
      userId: 'abcdefghijk',
      username: 'abcdefgh',
      expiresAt: Date.parse('2026-07-17T16:00:00.000Z'),
    });
    handler('session:start', { expiresAt: 'invalid' });
    expect(states.turn.get()?.userId).toBe('abcdefghijk');
  });

  it('ends only the matching turn and reports the end of the own turn', () => {
    const { handler, states, onOwnTurnEnded } = buildHandler();
    states.turn.set(turnOf('user-1'));
    handler('session:end', { userId: 'other-user' });
    expect(states.turn.get()).toEqual(turnOf('user-1'));
    expect(onOwnTurnEnded).not.toHaveBeenCalled();
    handler('queue:turn-end', { userId: 'user-1' });
    expect(states.turn.get()).toBeNull();
    expect(onOwnTurnEnded).toHaveBeenCalledTimes(1);
    states.turn.set(turnOf('other-user'));
    handler('session:end', {});
    expect(states.turn.get()).toBeNull();
  });

  it('applies only moderation events for the current viewer', () => {
    const { handler, states } = buildHandler();
    for (const event of ['mod:timeout', 'mod:ban', 'mod:kick', 'mod:unban']) {
      handler(event, { userId: 'other-user' });
    }
    expect(states.restriction.get()).toBeNull();
    expect(pushToast).not.toHaveBeenCalled();

    handler('mod:timeout', { userId: 'user-1', expiresAt: '2026-07-17T17:00:00.000Z' });
    expect(states.restriction.get()).toEqual({
      action: 'TIMEOUT',
      expiresAt: Date.parse('2026-07-17T17:00:00.000Z'),
    });
    handler('mod:ban', { userId: 'user-1' });
    expect(states.restriction.get()).toEqual({ action: 'BAN', expiresAt: null });
    handler('mod:unban', { userId: 'user-1' });
    expect(states.restriction.get()).toBeNull();
    handler('mod:kick', { userId: 'user-1' });
    expect(pushToast).toHaveBeenCalledWith('A moderator removed you from the queue.', 'error', 2600);
  });

  it('clears queue and turn when the robot goes offline', () => {
    const { handler, states } = buildHandler();
    states.queue.set([{ userId: 'user-1', username: 'Alice', position: 1 }]);
    states.turn.set(turnOf('user-1'));
    handler('robot:status', { status: 'BUSY' });
    expect(states.queue.get()).toHaveLength(1);
    handler('robot:status', { status: 'OFFLINE' });
    expect(states.robotStatus.get()).toBe('OFFLINE');
    expect(states.queue.get()).toEqual([]);
    expect(states.turn.get()).toBeNull();
    handler('robot:status', { status: 'BROKEN' });
    expect(states.robotStatus.get()).toBe('OFFLINE');
  });

  it('remembers how long a server restart takes', () => {
    const { handler, reconnectRetryAfterRef } = buildHandler();
    handler('server:shutdown', { retryAfterMs: 20 });
    expect(reconnectRetryAfterRef.current).toBe(1000);
    handler('server:shutdown', { retryAfterMs: Number.NaN });
    expect(reconnectRetryAfterRef.current).toBe(12_000);
  });

  it('publishes wallet balance updates and handles insufficient-credit messages', () => {
    const { handler } = buildHandler();
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    handler('wallet:update', { balance: 'invalid' });
    expect(dispatch).not.toHaveBeenCalled();
    handler('wallet:update', { balance: 42 });
    expect((dispatch.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ balance: 42 });
    handler('wallet:insufficient', { required: 5 });
    handler('wallet:insufficient', {});
    expect(pushToast).toHaveBeenCalledWith('Not enough credits. This button costs 5.', 'error', 3500);
    expect(pushToast).toHaveBeenCalledWith('Not enough credits for this button.', 'error', 3500);
  });

  it('handles errors that need more than a message', async () => {
    const { handler, states, ws, onAccessLost } = buildHandler();
    handler('error', { message: 'Invalid session token' });
    await vi.waitFor(() => expect(api.syncTokenFromStore).toHaveBeenCalled());
    expect(ws.close).toHaveBeenCalled();

    handler('error', { message: 'Room access verification required' });
    expect(onAccessLost).toHaveBeenCalledTimes(1);

    handler('error', {
      message: 'You are restricted in this room',
      restriction: { action: 'TIMEOUT', expiresAt: '2026-07-17T17:00:00.000Z' },
    });
    expect(states.restriction.get()?.action).toBe('TIMEOUT');
    handler('error', { message: 'You are restricted in this room', restriction: { action: 'BAN' } });
    expect(states.restriction.get()).toEqual({ action: 'BAN', expiresAt: null });

    handler('error', { code: 'EMERGENCY_STOPPED', message: 'Emergency stop is active.' });
    expect(pushToast).not.toHaveBeenCalled();
  });

  it('shows other errors in plain words', () => {
    const { handler } = buildHandler();
    handler('error', { message: 'Robot realtime control channel is offline' });
    handler('error', {});
    expect(pushToast).toHaveBeenCalledWith(
      'The robot is not responding. Try again shortly.',
      'error',
      undefined,
    );
    expect(pushToast).toHaveBeenCalledWith("That didn't work. Try again.", 'error', undefined);
    handler('unknown:event', {});
  });
});
