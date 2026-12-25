import { LIMITS, WS_EVENTS } from '@botparty/shared';
import { ChatHandler } from './chat.handler';
import { createWsClient } from '../test/ws-client.fixture';

const ROBOT_ID = '550e8400-e29b-41d4-a716-446655440000';
const CLIENT_MESSAGE_ID = '8d56b8dc-d747-4e2b-a9ee-6a1f97083c44';

describe('ChatHandler', () => {
  function buildHandler(guestChat = true) {
    const ctx = {
      broadcastToRoom: jest.fn(),
      getOpenRobotClient: jest.fn(),
      sendToRobot: jest.fn(),
      getRestriction: jest.fn().mockResolvedValue(null),
      buildCommandMetadata: jest.fn().mockReturnValue({ source: 'viewer' }),
      reserveChatMessage: jest.fn().mockResolvedValue(true),
    };
    const robotsService = {
      findByIdCached: jest.fn().mockResolvedValue({ id: ROBOT_ID, ownerId: 'owner-1' }),
      getAccessPolicy: jest.fn().mockResolvedValue({ chat: 'ALL', chatPauseSec: 0 }),
      appendChatMessage: jest.fn().mockResolvedValue(undefined),
    };
    const moderationService = {
      sanitizeChatContent: jest
        .fn()
        .mockReturnValue({ sanitized: 'hello world', hasIllegalChars: false }),
      containsForbiddenSymbols: jest.fn().mockReturnValue(false),
      containsProfanity: jest.fn().mockReturnValue(false),
      recordProfanityEvent: jest.fn().mockResolvedValue(undefined),
    };

    return {
      handler: new ChatHandler(ctx, robotsService, moderationService, {
        current: { registrationOpen: true, guestChat, blockedWords: [], notice: null },
      }),
      ctx,
      robotsService,
      moderationService,
    };
  }

  function createClient(overrides: Record<string, unknown> = {}) {
    return createWsClient({
      id: 'viewer-1',
      send: jest.fn(),
      watchingRobotId: ROBOT_ID,
      userId: 'user-1',
      username: 'alpha',
      role: 'USER',
      isGuest: false,
      ...overrides,
    });
  }

  it('requires authenticated users when chat access is restricted', async () => {
    const { handler, robotsService } = buildHandler();
    const client = createClient({ userId: 'guest:abc', username: 'guest', isGuest: true });
    robotsService.getAccessPolicy.mockResolvedValueOnce({ chat: 'AUTHENTICATED' });

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'hello',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({
        event: WS_EVENTS.ERROR,
        data: { code: 'CHAT_NOT_SENT', message: 'Please sign in to chat in this room', clientMessageId: CLIENT_MESSAGE_ID },
      }),
    );
  });

  it('keeps guests from writing anywhere when the site says so', async () => {
    const { handler, ctx } = buildHandler(false);
    const guest = createClient({ userId: 'guest:abc', isGuest: true });
    const message = { robotId: ROBOT_ID, content: 'hello', clientMessageId: CLIENT_MESSAGE_ID };
    await handler.handle(guest, message);
    expect(guest.send).toHaveBeenCalledWith(expect.stringContaining('Sign in to write in the chat.'));
    expect(ctx.broadcastToRoom).not.toHaveBeenCalled();
    await handler.handle(createClient(), message);
    expect(ctx.broadcastToRoom).toHaveBeenCalledTimes(1);
  });

  describe('pause between messages', () => {
    afterEach(() => jest.restoreAllMocks());

    it('holds back the next message of a viewer, also from another tab', async () => {
      const { handler, ctx, robotsService } = buildHandler();
      robotsService.getAccessPolicy.mockResolvedValue({ chat: 'ALL', chatPauseSec: 30 });
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const write = async (id: string, overrides = {}) => {
        const client = createClient(overrides);
        await handler.handle(client, { robotId: ROBOT_ID, content: 'hello', clientMessageId: id });
        return jest.mocked(client.send).mock.calls.map(([text]) => String(text)).join();
      };
      const other = '6f1ed002-ab5d-4b42-8b0a-5f3c5e1f9d11';

      expect(await write(CLIENT_MESSAGE_ID)).toBe('');
      now.mockReturnValue(1_700_000_010_500);
      expect(await write(other)).toContain('Wait 20 more seconds before your next message.');
      expect(await write(CLIENT_MESSAGE_ID)).toBe('');
      expect(ctx.broadcastToRoom).toHaveBeenCalledTimes(1);
      expect(await write(other, { userId: 'user-2' })).toBe('');
      now.mockReturnValue(1_700_000_030_000);
      expect(await write(other)).toBe('');
      expect(ctx.broadcastToRoom).toHaveBeenCalledTimes(3);
    });

    it.each([{ userId: 'owner-1' }, { userId: 'mod-1', role: 'MOD' }])('does not apply to %j', async (who) => {
      const { handler, ctx, robotsService } = buildHandler();
      robotsService.getAccessPolicy.mockResolvedValue({ chat: 'ALL', chatPauseSec: 60 });
      for (const clientMessageId of [CLIENT_MESSAGE_ID, '6f1ed002-ab5d-4b42-8b0a-5f3c5e1f9d11']) {
        await handler.handle(createClient(who), { robotId: ROBOT_ID, content: 'hello', clientMessageId });
      }
      expect(ctx.broadcastToRoom).toHaveBeenCalledTimes(2);
    });
  });

  it('rejects sanitized messages that still contain illegal characters', async () => {
    const { handler, moderationService } = buildHandler();
    const client = createClient();
    moderationService.sanitizeChatContent.mockReturnValueOnce({
      sanitized: 'hello',
      hasIllegalChars: true,
    });

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'hello\u0000',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({
        event: WS_EVENTS.ERROR,
        data: { code: 'CHAT_NOT_SENT', message: 'Message contains invalid characters', clientMessageId: CLIENT_MESSAGE_ID },
      }),
    );
  });

  it('blocks forbidden symbol messages and records the event for signed-in users', async () => {
    const { handler, moderationService } = buildHandler();
    const client = createClient();
    moderationService.containsForbiddenSymbols.mockReturnValueOnce(true);

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'heil hitler',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(moderationService.recordProfanityEvent).toHaveBeenCalledWith({
      robotId: ROBOT_ID,
      userId: 'user-1',
      username: 'alpha',
      content: 'hello world',
    });
    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({
        event: WS_EVENTS.ERROR,
        data: { code: 'CHAT_NOT_SENT', message: 'Message blocked by the chat filter', clientMessageId: CLIENT_MESSAGE_ID },
      }),
    );
  });

  it('rejects chat messages from actively restricted users', async () => {
    const { handler, ctx } = buildHandler();
    const client = createClient();
    ctx.getRestriction.mockResolvedValueOnce({ action: 'TIMEOUT' });

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'hello',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({
        event: WS_EVENTS.ERROR,
        data: { code: 'CHAT_NOT_SENT', message: 'You are restricted in this room', clientMessageId: CLIENT_MESSAGE_ID, restriction: { action: 'TIMEOUT' } },
      }),
    );
  });

  it('broadcasts, persists, and forwards accepted chat messages to the robot client', async () => {
    const { handler, ctx, robotsService } = buildHandler();
    const robotClient = { send: jest.fn() };
    const client = createClient();
    const now = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    ctx.getOpenRobotClient.mockReturnValue(robotClient);

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'hello',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(ctx.broadcastToRoom).toHaveBeenCalledWith(
      ROBOT_ID,
      WS_EVENTS.CHAT_MESSAGE,
      expect.objectContaining({
        userId: 'user-1',
        username: 'alpha',
        content: 'hello world',
        timestamp: now,
        clientMessageId: CLIENT_MESSAGE_ID,
      }),
    );
    expect(robotsService.appendChatMessage).toHaveBeenCalledWith(
      ROBOT_ID,
      'user-1',
      'hello world',
      now,
      CLIENT_MESSAGE_ID,
    );
    expect(ctx.sendToRobot).toHaveBeenCalledWith(robotClient, {
      event: WS_EVENTS.CONTROL_COMMAND,
      data: {
        commandId: expect.any(String),
        command: 'chat',
        value: { message: 'hello world', sender: 'alpha', anonymous: false },
        metadata: { source: 'viewer' },
        timestamp: now,
      },
    });

    jest.restoreAllMocks();
  });

  it('rate limits repeated chat messages for normal viewers', async () => {
    const { handler, ctx } = buildHandler();
    const client = createClient({ lastChatAt: 5_000 });
    jest.spyOn(Date, 'now').mockReturnValue(5_000 + LIMITS.CHAT_RATE_LIMIT_MS - 1);

    await handler.handle(client, {
      robotId: ROBOT_ID,
      content: 'hello again',
      clientMessageId: CLIENT_MESSAGE_ID,
    });

    expect(ctx.broadcastToRoom).not.toHaveBeenCalled();
    expect(client.send).toHaveBeenCalledWith(expect.stringContaining('"code":"CHAT_NOT_SENT"'));

    jest.restoreAllMocks();
  });

  it('tells the sender about every other message that was not delivered', async () => {
    const message = { robotId: ROBOT_ID, content: 'hello', clientMessageId: CLIENT_MESSAGE_ID };
    const cases: Array<[string, (built: ReturnType<typeof buildHandler>) => Record<string, unknown> | undefined, unknown]> = [
      ['Messages must have 1 to 300 characters', () => undefined, { ...message, content: '' }],
      ['Join the room before chatting', () => ({ watchingRobotId: undefined }), message],
      ['Chat is off for this robot', ({ robotsService }) => {
        robotsService.getAccessPolicy.mockResolvedValue({ chat: 'DISABLED' });
        return undefined;
      }, message],
      ['Message is empty', ({ moderationService }) => {
        moderationService.sanitizeChatContent.mockReturnValue({ sanitized: '', hasIllegalChars: false });
        return undefined;
      }, message],
      ['Message not sent. Please try again.', ({ robotsService }) => {
        robotsService.findByIdCached.mockRejectedValue(new Error('database offline'));
        return undefined;
      }, message],
    ];
    for (const [text, prepare, data] of cases) {
      const built = buildHandler();
      const client = createClient(prepare(built) ?? {});
      await built.handler.handle(client, data);
      expect(client.send).toHaveBeenCalledWith(JSON.stringify({
        event: WS_EVENTS.ERROR,
        data: { code: 'CHAT_NOT_SENT', message: text, clientMessageId: CLIENT_MESSAGE_ID },
      }));
      expect(built.ctx.broadcastToRoom).not.toHaveBeenCalled();
    }
  });

  it('stays quiet about a repeated message and lets the owner write while chat is off', async () => {
    const { handler, ctx, robotsService } = buildHandler();
    const message = { robotId: ROBOT_ID, content: 'hello', clientMessageId: CLIENT_MESSAGE_ID };
    ctx.reserveChatMessage.mockResolvedValueOnce(false);
    const client = createClient();
    await handler.handle(client, message);
    expect(client.send).not.toHaveBeenCalled();
    expect(ctx.broadcastToRoom).not.toHaveBeenCalled();

    robotsService.getAccessPolicy.mockResolvedValue({ chat: 'DISABLED' });
    await handler.handle(createClient({ userId: 'owner-1' }), message);
    expect(ctx.broadcastToRoom).toHaveBeenCalledTimes(1);
  });
});
