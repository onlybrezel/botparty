import type { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { WsAdapter } from '@nestjs/platform-ws';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import WebSocket from 'ws';
import { AuthService } from '../auth/auth.service';
import { CsrfOriginGuard } from '../auth/guards/csrf-origin.guard';
import { FeatureFlagsService } from '../common/feature-flags.service';
import { ControlsService } from '../controls/controls.service';
import { LivekitService } from '../livekit/livekit.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueService } from '../queue/queue.service';
import { RedisService } from '../redis/redis.service';
import { SiteSettingsService } from '../site/site-settings.service';
import { StaffLogService } from '../moderation/staff-log.service';
import { RobotsService } from '../robots/robots.service';
import { SessionsService } from '../sessions/sessions.service';
import { WalletService } from '../wallet/wallet.service';
import { BotGateway } from './bot.gateway';
import { LiveRobots, LiveRobotsModule } from './live-robots';

const ORIGIN = 'https://robots.example';
const ROBOT_ID = '550e8400-e29b-41d4-a716-446655440000';
const COMMAND_ID = 'd9428888-122b-11e1-b85c-61cd3cbb3210';
const ROBOT_SECRET = 'robot-secret';
// Lower than the number of events in one test: the HTTP limit must not count them.
const HTTP_LIMIT = 3;

// Sent by the robot client as it is.
const CLIENT_TELEMETRY = {
  clientVersion: '1.9.0',
  buildId: 'a1b2c3d',
  gitBranch: null,
  gitCommit: null,
  gitDirty: null,
  pythonVersion: '3.13.5',
  cpuPercent: 12.5,
  memoryPercent: 41.2,
  temperatureC: null,
  uptimeSec: 86_400,
  controlConnected: true,
  livekitConnected: true,
  commandsReceived: 12,
  cameraFrames: 9000,
  controlReconnects: 1,
  mediaReconnects: 0,
  controlDisconnects: 1,
  safetyStops: 0,
  watchdogStops: 2,
  emergencyStops: 0,
  commandQueueDrops: 0,
  staleCommands: 0,
  botpartyStreamerVersion: '1.9.0',
  emergencyStopped: false,
};

interface Message {
  event: string;
  data: Record<string, unknown>;
}

class TestSocket {
  readonly messages: Message[] = [];
  closed: { code: number; reason: string } | null = null;

  private constructor(readonly socket: WebSocket) {
    socket.on('message', (raw: Buffer) => this.messages.push(JSON.parse(raw.toString('utf8')) as Message));
    socket.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString('utf8') };
    });
  }

  static async open(port: number, headers: Record<string, string>): Promise<TestSocket> {
    const client = new TestSocket(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers }));
    await new Promise((resolve, reject) => {
      client.socket.once('open', resolve);
      client.socket.once('error', reject);
    });
    return client;
  }

  send(event: string, data: unknown) {
    this.socket.send(JSON.stringify({ event, data }));
  }

  all(event: string) {
    return this.messages.filter((message) => message.event === event).map((message) => message.data);
  }

  async next(event: string, match: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const wanted: unknown = expect.objectContaining(match);
    return waitFor(
      () => this.all(event).find((data) => (wanted as { asymmetricMatch(value: unknown): boolean }).asymmetricMatch(data)),
      () => `${event} ${JSON.stringify(match)}; got ${JSON.stringify(this.messages)}`,
    );
  }

  commands() {
    return this.all('control:command').map((data) => data['command']);
  }

  /** Everything sent before has been handled. */
  async settle() {
    await new Promise((resolve) => {
      this.socket.once('pong', resolve);
      this.socket.ping();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitFor<T>(read: () => T | null | undefined | false, what: () => string): Promise<T> {
  const until = performance.now() + 2_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (performance.now() > until) throw new Error(`Timed out waiting for ${what()}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function fakeRedis() {
  const values = new Map<string, string>();
  const listeners: Array<(pattern: string, channel: string, message: string) => void> = [];
  return {
    values,
    publish: async (channel: string, message: string) => {
      setImmediate(() => listeners.forEach((listener) => listener('*', channel, message)));
      return 1;
    },
    duplicate: () => ({
      connect: async () => undefined,
      on: (_event: string, listener: (typeof listeners)[number]) => listeners.push(listener),
      psubscribe: async () => undefined,
      quit: async () => 'OK',
    }),
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    del: async (key: string) => (values.delete(key) ? 1 : 0),
  };
}

async function start(savedValues: Record<string, string> = {}) {
  const redis = fakeRedis();
  for (const [key, value] of Object.entries(savedValues)) redis.values.set(key, value);
  const robot = {
    id: ROBOT_ID,
    name: 'Rover',
    slug: 'rover',
    ownerId: 'owner',
    owner: { username: 'owner' },
    status: 'ONLINE',
    queueMode: 'FIRST_COME',
    maxTurnTime: 60_000,
  };
  const access = { chat: 'ALL', control: 'ALL' };
  const actions: Array<Record<string, unknown>> = [];
  const queue: string[] = [];
  const restrictions = new Map<string, { action: string }>();
  const robots = {
    findById: async () => robot,
    findByIdCached: async () => robot,
    getAccessPolicy: async () => access,
    resolveRoomAccessActorId: async () => null,
    resolveGuestActorId: (id?: string) => (id ? `guest:${id}` : null),
    validateRoomAccess: jest.fn().mockResolvedValue(true),
    validateRobotAuth: jest.fn().mockResolvedValue(true),
    getRecentChatMessages: jest.fn().mockResolvedValue([{ userId: 'old', username: 'old', content: 'earlier', timestamp: 1 }]),
    appendChatMessage: async () => undefined,
    updateStatus: jest.fn().mockResolvedValue(undefined),
    touchHeartbeat: async () => undefined,
    ingestRobotTelemetryByRobotId: jest.fn().mockResolvedValue(undefined),
    consumeActionsByRobotId: async () => ({ robotId: ROBOT_ID, stream: {}, actions: actions.splice(0) }),
  };
  const queueService = {
    getQueue: async () => queue.map((userId) => ({ userId, user: { username: userId, displayName: null } })),
    listQueuedRobotIds: async () => (queue.length ? [ROBOT_ID] : []),
    leave: async (_robotId: string, userId: string) => {
      const index = queue.indexOf(userId);
      if (index < 0) return { removed: false };
      queue.splice(index, 1);
      await redis.publish(`queue:${ROBOT_ID}`, '{"type":"leave"}');
      return { removed: true };
    },
  };
  const staffLog = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = { publishSafely: jest.fn().mockResolvedValue(null) };
  let sessionNumber = 0;
  const sessions = {
    create: async () => ({ id: `session-${(sessionNumber += 1)}` }),
    end: jest.fn().mockResolvedValue(undefined),
    findActiveForTurnRecovery: async () => null,
  };
  const livekit = {
    refreshRecordingState: async () => undefined,
    removeRobot: jest.fn().mockResolvedValue(undefined),
    removeViewers: jest.fn().mockResolvedValue(undefined),
    removeViewer: jest.fn().mockResolvedValue(undefined),
    stopRoomRecording: jest.fn().mockResolvedValue(undefined),
  };
  // Access tokens in this test are "<user>" or "<user>:<role>".
  const auth = {
    resolveValidAccessTokenPayload: jest.fn().mockImplementation(async (token: string) => {
      const [sub, role = 'USER'] = decodeURIComponent(token).split(':');
      return { sub, username: sub, role, tokenVersion: 0 };
    }),
  };

  const module = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: HTTP_LIMIT }]), LiveRobotsModule],
    providers: [
      BotGateway,
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: CsrfOriginGuard },
      { provide: ConfigService, useValue: new ConfigService({ CORS_ORIGIN: ORIGIN, ROBOT_JWT_SECRET: ROBOT_SECRET }) },
      { provide: JwtService, useValue: new JwtService({}) },
      { provide: RedisService, useValue: redis },
      { provide: RobotsService, useValue: robots },
      { provide: QueueService, useValue: queueService },
      { provide: SessionsService, useValue: sessions },
      { provide: LivekitService, useValue: livekit },
      { provide: AuthService, useValue: auth },
      { provide: ControlsService, useValue: { getEnabledButtonsForRobot: async () => [] } },
      {
        provide: ModerationService,
        useValue: {
          getActiveRestriction: async (_robotId: string, userId: string) => restrictions.get(userId) ?? null,
          sanitizeChatContent: (content: string) => ({ sanitized: content, hasIllegalChars: false }),
          containsForbiddenSymbols: () => false,
          containsProfanity: () => false,
        },
      },
      { provide: WalletService, useValue: { listStaleReservedControlIds: async () => [] } },
      { provide: FeatureFlagsService, useValue: { isEnabled: () => false } },
      { provide: NotificationsService, useValue: notifications },
      { provide: SiteSettingsService, useValue: { current: { guestChat: true } } },
      { provide: StaffLogService, useValue: staffLog },
    ],
  }).compile();
  const app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const live = app.get(LiveRobots);
  const sockets: TestSocket[] = [];

  const connect = async (headers: Record<string, string> = {}) => {
    const socket = await TestSocket.open(port, headers);
    sockets.push(socket);
    return socket;
  };
  /** A browser: origin and cookies like the real page, no access token in the message. */
  const visit = async (user: string | null, ip = '203.0.113.7', guestSessionId?: string) => {
    const cookie = user ? `bp_access=${encodeURIComponent(user)}; bp_csrf=csrf; bp_refresh=refresh` : 'theme=dark';
    const socket = await connect({ Origin: ORIGIN, Cookie: cookie, 'X-Forwarded-For': ip });
    socket.send('room:join', { robotId: ROBOT_ID, roomAccessToken: null, protocolVersion: 1, guestSessionId });
    return socket;
  };
  const join = async (user: string | null, ip?: string) => {
    const socket = await visit(user, ip);
    await socket.next('room:join');
    return socket;
  };
  const robotToken = new JwtService({}).sign(
    { sub: ROBOT_ID, scope: 'robot', deviceHash: 'a'.repeat(64), tokenVersion: 1 },
    { secret: ROBOT_SECRET },
  );
  const claim = async (token = robotToken) => {
    const socket = await connect();
    socket.send('robot:claim', { robotAuthToken: token, protocolVersion: 1 });
    return socket;
  };
  const connectRobot = async () => {
    const socket = await claim();
    await socket.next('robot:claim', { success: true });
    return socket;
  };
  const enqueue = async (user: string) => {
    queue.push(user);
    await redis.publish(`queue:${ROBOT_ID}`, '{"type":"join"}');
  };
  const moderate = (event: string, userId: string) =>
    redis.publish(`ws:moderation:${ROBOT_ID}`, JSON.stringify({ event, data: { userId } }));
  /** The robot is online and the user has the turn. */
  const drive = async (user: string) => {
    const robotSocket = await connectRobot();
    const driver = await join(user);
    await enqueue(user);
    await driver.next('queue:turn-start', { userId: user });
    return { robotSocket, driver };
  };
  const stop = async () => {
    for (const { socket } of sockets) socket.terminate();
    await app.close();
  };
  return {
    access, actions, app, auth, claim, connect, connectRobot, drive, enqueue, join, live, livekit, moderate,
    notifications, queue, redis, restrictions, robot, robots, sessions, staffLog, stop, visit,
  };
}

const command = (name: string, extra: Record<string, unknown> = {}) => ({
  robotId: ROBOT_ID,
  commandId: crypto.randomUUID(),
  command: name,
  timestamp: Date.now(),
  ...extra,
});

describe('Gateway over real WebSocket connections', () => {
  let server: Awaited<ReturnType<typeof start>>;

  beforeEach(async () => {
    server = await start();
  });
  afterEach(async () => {
    await server.stop();
  });

  describe('rooms', () => {
    it('joins with the session cookie and replies with the state of the robot', async () => {
      const viewer = await server.join('alice');

      expect(await viewer.next('room:join')).toEqual({
        ok: true,
        viewerCount: 1,
        protocolVersion: 1,
        minProtocolVersion: 1,
        clientProtocolVersion: 1,
        status: 'OFFLINE',
        emergencyStop: null,
        recording: false,
        turn: null,
      });
      expect(await viewer.next('presence:update')).toEqual({
        viewers: [{ userId: 'alice', username: 'alice', joinedAt: expect.any(Number) }],
      });
      expect(await viewer.next('chat:message')).toEqual(
        expect.objectContaining({ content: 'earlier', historical: true }),
      );
      expect(server.redis.values.get(`robot:viewer-count:${ROBOT_ID}`)).toBe('1');
    });

    it('announces a person once, however many tabs are open', async () => {
      const watcher = await server.join('watcher');
      const tabs = [await server.join('alice'), await server.join('alice')];
      await watcher.settle();
      expect(watcher.all('presence:join')).toEqual([{ userId: 'alice', username: 'alice' }]);

      tabs[0]?.socket.close();
      await watcher.settle();
      expect(watcher.all('presence:leave')).toEqual([]);
      tabs[1]?.socket.close();
      await watcher.next('presence:leave', { userId: 'alice' });
    });

    it('lets a school class of guests watch, up to a limit per address', async () => {
      for (let count = 0; count < 150; count += 1) {
        const guest = await server.visit(null);
        const answer = await waitFor(
          () => guest.messages.find(({ event }) => event === 'room:join' || event === 'error'),
          () => 'an answer',
        );
        if (answer.event === 'error') {
          expect(answer.data).toEqual({ message: 'Too many guests from this network. Sign in to enter.' });
          expect(count).toBeGreaterThan(30);
          await server.join(null, '198.51.100.9');
          return;
        }
      }
      throw new Error('No limit');
    });

    it('does not turn a signed-in page into a guest', async () => {
      const viewer = await server.connect({ Origin: ORIGIN });
      viewer.send('room:join', { robotId: ROBOT_ID, signedIn: true, guestSessionId: 'page-guest' });
      await viewer.next('error', { message: 'Invalid session token' });
      expect(viewer.all('room:join')).toEqual([]);
      expect(server.live.isInRoom(ROBOT_ID, 'guest:page-guest')).toBe(false);
    });

    it('never answers a join with an older state than the room already sent', async () => {
      const robot = await server.connectRobot();
      const owner = await server.join('owner');
      let release: (messages: []) => void = () => undefined;
      server.robots.getRecentChatMessages.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
      const viewer = await server.visit('alice');
      await owner.next('presence:join', { userId: 'alice' });

      owner.send('control:emergency-stop', { robotId: ROBOT_ID });
      await robot.next('control:emergency-stop');
      await viewer.next('robot:emergency-stopped');
      release([]);

      const reply = await viewer.next('room:join');
      expect(reply['emergencyStop']).toMatchObject({ by: 'owner' });
    });

    it('refuses foreign pages, bad sessions, closed rooms and malformed requests', async () => {
      const foreign = await server.connect({ Origin: 'https://evil.example' });
      await waitFor(() => foreign.closed, () => 'close');
      expect(foreign.closed).toEqual({ code: 1008, reason: 'Origin not allowed' });

      server.auth.resolveValidAccessTokenPayload.mockRejectedValueOnce(new Error('bad token'));
      const invalid = await server.visit('alice');
      await invalid.next('error', { message: 'Failed to validate session token' });

      server.robots.validateRoomAccess.mockResolvedValueOnce(false);
      const locked = await server.visit('alice');
      await locked.next('error', { message: 'Room access verification required' });

      const broken = await server.connect({ Origin: ORIGIN });
      broken.send('room:join', { robotId: 'rover' });
      await broken.next('error', { message: 'Invalid room join payload' });
    });

    it('closes a connection when its login is no longer valid', async () => {
      const viewer = await server.join('alice');
      server.auth.resolveValidAccessTokenPayload.mockResolvedValue(null);

      await server.app.get(BotGateway).revalidateAuthenticatedSockets();

      await viewer.next('error', { message: 'Invalid session token' });
      await waitFor(() => viewer.closed, () => 'close');
      expect(viewer.closed?.code).toBe(1008);
    });

    it('knows a guest by the ID of the page, so a ban reaches page and video', async () => {
      const guest = await server.visit(null, '203.0.113.7', 'browser-1');
      await guest.next('presence:update', {
        viewers: [expect.objectContaining({ userId: 'guest:browser-1' })],
      });
      await server.moderate('mod:ban', 'guest:browser-1');
      await guest.next('mod:ban', { userId: 'guest:browser-1' });
      await waitFor(() => server.livekit.removeViewer.mock.calls.length, () => 'video to end');
      expect(server.livekit.removeViewer).toHaveBeenCalledWith(ROBOT_ID, 'guest:browser-1');
    });
  });

  describe('driving', () => {
    it('passes commands of the driver to the robot, more of them than the HTTP limit allows', async () => {
      const { robotSocket, driver } = await server.drive('alice');

      driver.send('control:command', command('forward', { commandId: COMMAND_ID, buttonId: null, value: null }));
      await robotSocket.next('control:command', { commandId: COMMAND_ID });
      for (let count = 0; count < HTTP_LIMIT * 3; count += 1) driver.send('control:command', command('stop'));
      await waitFor(() => robotSocket.commands().length === 1 + HTTP_LIMIT * 3, () => 'all commands');

      expect(robotSocket.all('control:command')[0]).toEqual({
        commandId: COMMAND_ID,
        command: 'forward',
        timestamp: expect.any(Number),
        metadata: expect.objectContaining({ robotId: ROBOT_ID, source: 'gateway' }),
      });
      expect(driver.all('error')).toEqual([]);

      robotSocket.send('control:ack', { commandId: COMMAND_ID, status: 'ACK' });
      robotSocket.send('control:ack', { commandId: COMMAND_ID, status: 'NACK', message: null });
      await robotSocket.settle();
      expect(robotSocket.all('error')).toEqual([]);
    });

    it('does nothing for people who may not drive, whatever clock they send', async () => {
      const { robotSocket } = await server.drive('alice');
      const guest = await server.join(null);
      const outside = await server.connect({ Origin: ORIGIN });
      for (const socket of [guest, outside]) {
        socket.send('control:command', command('forward', { timestamp: 0 }));
        socket.send('control:command', command('stop', { timestamp: 0 }));
        socket.send('control:emergency-stop', { robotId: ROBOT_ID });
        await socket.next('error');
        await socket.settle();
      }

      expect(robotSocket.commands()).toEqual([]);
      expect(robotSocket.all('control:emergency-stop')).toEqual([]);
      expect(server.live.currentDriver(ROBOT_ID)).toBe('alice');
    });

    it('lets a lone driver go on in the same session until someone waits', async () => {
      server.robot.maxTurnTime = 250;
      const { robotSocket, driver } = await server.drive('alice');
      const starts = await waitFor(
        () => driver.all('queue:turn-start').length >= 3 && driver.all('queue:turn-start'),
        () => 'three starts',
      );
      expect(new Set(starts.map(({ sessionId }) => sessionId)).size).toBe(1);
      expect(Number(starts[2]?.['expiresAt'])).toBeGreaterThan(Number(starts[0]?.['expiresAt']));
      expect(driver.all('session:start')).toHaveLength(1);
      expect(driver.all('queue:turn-end')).toEqual([]);
      driver.send('control:command', command('forward'));
      await robotSocket.next('control:command', { command: 'forward' });

      const next = await server.join('bob');
      await server.enqueue('bob');
      await driver.next('queue:turn-end', { userId: 'alice', reason: 'timeout' });
      await next.next('queue:turn-start', { userId: 'bob' });
      expect(server.sessions.end).toHaveBeenCalledTimes(1);
      expect(server.sessions.end).toHaveBeenCalledWith('session-1', expect.objectContaining({ totalCommands: 1 }));
    });

    it('stops the robot at once when the driver disconnects', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      driver.socket.terminate();
      await robotSocket.next('control:command', { command: 'stop', value: { reason: 'Driver disconnected' } });
      // A short interruption does not cost the turn.
      expect(server.live.currentDriver(ROBOT_ID)).toBe('alice');
      const back = await server.join('alice');
      expect((await back.next('room:join'))['turn']).toEqual(
        expect.objectContaining({ sessionId: 'session-1', userId: 'alice' }),
      );
    });

    it('sends away everyone who lost access: robot stops, turn, queue and video end', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      const waiting = await server.join('bob');
      await server.enqueue('bob');
      const owner = await server.join('owner');
      server.robots.validateRoomAccess.mockImplementation(async ({ actorId }) => actorId === 'owner');

      await server.live.accessChanged(ROBOT_ID);

      await robotSocket.next('control:command', { command: 'stop' });
      await driver.next('error', { message: 'Room access verification required' });
      await waiting.next('error', { message: 'Room access verification required' });
      await owner.next('queue:turn-end', { userId: 'alice' });
      expect(server.queue).toEqual([]);
      expect(server.live.currentDriver(ROBOT_ID)).toBeNull();
      expect(server.live.isInRoom(ROBOT_ID, 'owner')).toBe(true);
      expect(server.livekit.removeViewers).toHaveBeenCalledWith(ROBOT_ID);

      robotSocket.messages.length = 0;
      driver.send('control:command', command('forward'));
      await driver.settle();
      expect(robotSocket.commands()).toEqual([]);
    });

    it('stops the robot at once when the account of the driver is switched off', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      const other = await server.join('bob');
      server.auth.resolveValidAccessTokenPayload.mockResolvedValue(null);

      await server.live.accountChanged('alice');

      await waitFor(() => driver.closed, () => 'close');
      await robotSocket.next('control:command', { command: 'stop' });
      expect(other.closed).toBeNull();
    });

    it('hands over to the next person after a kick and lets the first one watch on', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      const next = await server.join('bob');
      await server.enqueue('bob');
      await server.moderate('mod:kick', 'alice');

      await next.next('queue:turn-start', { userId: 'bob' });
      await robotSocket.next('control:command', { command: 'stop' });
      expect(server.livekit.removeViewer).not.toHaveBeenCalled();
      const before = robotSocket.commands().length;
      driver.send('control:command', command('forward'));
      await driver.next('error', { message: 'Wait for your turn in the queue before sending controls' });
      expect(robotSocket.commands()).toHaveLength(before);
    });
  });

  describe('without entering the room', () => {
    it('ends a turn like any other: robot stops, everyone is told, the next person drives', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      const next = await server.join('bob');
      await server.enqueue('bob');
      await server.live.removeFromLine(ROBOT_ID, 'alice');
      await robotSocket.next('control:command', { command: 'stop' });
      await driver.next('queue:turn-end', { userId: 'alice' });
      await next.next('queue:turn-start', { userId: 'bob' });
      expect(server.queue).toEqual(['bob']);
      expect(server.live.viewerCount(ROBOT_ID)).toBe(2);
      expect(server.live.viewerCount()).toBe(2);
    });

    it('stops a robot once and names who did it', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      await expect(server.live.stopRobot(ROBOT_ID, 'mod', 'mod-1')).resolves.toBe(true);
      await robotSocket.next('control:emergency-stop');
      await driver.next('robot:emergency-stopped', { by: 'mod' });
      await expect(server.live.stopRobot(ROBOT_ID, 'other', 'mod-2')).resolves.toBe(false);
      await expect(server.live.stoppedBy(ROBOT_ID)).resolves.toBe('mod');
    });
  });

  describe('emergency stop', () => {
    it('stops the robot, ends the turn, tells everyone and refuses commands until it is released', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      driver.send('control:emergency-stop', { robotId: ROBOT_ID });

      await robotSocket.next('control:emergency-stop');
      const stopped = await driver.next('robot:emergency-stopped');
      expect(stopped).toEqual({ robotId: ROBOT_ID, by: 'alice', at: expect.any(Number) });
      await driver.next('queue:turn-end', { userId: 'alice', reason: 'emergency-stop' });
      expect(server.live.currentDriver(ROBOT_ID)).toBeNull();

      const later = await server.join('bob');
      expect((await later.next('room:join'))['emergencyStop']).toEqual({ by: 'alice', at: stopped['at'] });
      await server.enqueue('bob');
      later.send('control:command', command('forward'));
      await later.next('error', { code: 'EMERGENCY_STOPPED' });
      expect(server.live.currentDriver(ROBOT_ID)).toBeNull();
      expect(robotSocket.commands()).not.toContain('forward');

      server.actions.push({ id: '1', type: 'reset_safety', createdAt: 1 });
      await server.live.actionQueued(ROBOT_ID, 'reset_safety');

      await robotSocket.next('robot:actions', { actions: [{ id: '1', type: 'reset_safety', createdAt: 1 }] });
      expect(await later.next('robot:emergency-reset')).toEqual({ robotId: ROBOT_ID });
      await later.next('queue:turn-start', { userId: 'bob' });
      expect(server.redis.values.has(`robot:emergency-stop:${ROBOT_ID}`)).toBe(false);
    });

    it.each(['owner', 'mod:MOD', 'boss:ADMIN'])('may be used by %s without a turn', async (user) => {
      const { robotSocket } = await server.drive('alice');
      const staff = await server.join(user);
      staff.send('control:emergency-stop', { robotId: ROBOT_ID });
      await robotSocket.next('control:emergency-stop');
      await staff.settle();
      expect(server.staffLog.record).toHaveBeenCalledTimes(user === 'owner' ? 0 : 1);
    });

    it('tells the owner once when someone else pressed it', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      driver.send('control:emergency-stop', { robotId: ROBOT_ID });
      await robotSocket.next('control:emergency-stop');
      driver.send('control:emergency-stop', { robotId: ROBOT_ID });
      await driver.settle();
      const stops = () =>
        server.notifications.publishSafely.mock.calls.filter(
          ([input]) => (input as { kind: string }).kind === 'ROBOT_STOPPED',
        );
      expect(stops()).toEqual([
        [expect.objectContaining({ userId: 'owner', title: 'Rover was stopped', body: expect.stringContaining('alice pressed') })],
      ]);
    });

    it('does not tell owners about their own stop', async () => {
      const { robotSocket } = await server.drive('alice');
      const owner = await server.join('owner');
      owner.send('control:emergency-stop', { robotId: ROBOT_ID });
      await robotSocket.next('control:emergency-stop');
      await owner.settle();
      expect(server.notifications.publishSafely).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'ROBOT_STOPPED' }),
      );
    });

    it('is refused for viewers and guests while there is a queue', async () => {
      const { robotSocket } = await server.drive('alice');
      for (const user of ['bob', null]) {
        const viewer = await server.join(user);
        viewer.send('control:emergency-stop', { robotId: ROBOT_ID });
        await viewer.next('error', { message: 'Only the driver, the owner and moderators can use the emergency stop' });
      }
      expect(robotSocket.all('control:emergency-stop')).toEqual([]);
    });

    it('is open to everyone who may drive when there is no queue', async () => {
      server.robot.queueMode = 'DISABLED';
      server.access.control = 'AUTHENTICATED';
      const robotSocket = await server.connectRobot();
      const guest = await server.join(null);
      guest.send('control:emergency-stop', { robotId: ROBOT_ID });
      await guest.next('error');
      expect(robotSocket.all('control:emergency-stop')).toEqual([]);

      const viewer = await server.join('bob');
      viewer.send('control:emergency-stop', { robotId: ROBOT_ID });
      await robotSocket.next('control:emergency-stop');
    });

    it('survives a server restart and is sent again when the robot connects', async () => {
      await server.stop();
      server = await start({ [`robot:emergency-stop:${ROBOT_ID}`]: '{"by":"alice","at":5}' });
      const robotSocket = await server.connectRobot();
      await robotSocket.next('control:emergency-stop');
      const viewer = await server.join('bob');
      expect((await viewer.next('room:join'))['emergencyStop']).toEqual({ by: 'alice', at: 5 });
    });

    it('is taken over from a robot that reports being locked, but not right after the release', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      await server.live.actionQueued(ROBOT_ID, 'reset_safety');
      robotSocket.send('robot:telemetry', { emergencyStopped: true });
      await robotSocket.settle();
      expect(driver.all('robot:emergency-stopped')).toEqual([]);

      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 6_000);
      robotSocket.send('robot:telemetry', { emergencyStopped: true });
      await driver.next('robot:emergency-stopped', { by: 'the robot' });
      clock.mockRestore();
    });
  });

  describe('robot connection', () => {
    it('accepts the telemetry of the real client', async () => {
      const robotSocket = await server.connectRobot();
      robotSocket.send('robot:heartbeat', {});
      await robotSocket.next('robot:heartbeat');
      robotSocket.send('robot:telemetry', CLIENT_TELEMETRY);
      robotSocket.send('robot:telemetry', { cpuPercent: 5, uptimeSec: 'long' });
      await waitFor(() => server.robots.ingestRobotTelemetryByRobotId.mock.calls.length === 2, () => 'telemetry');

      expect(robotSocket.all('error')).toEqual([]);
      expect(server.robots.ingestRobotTelemetryByRobotId).toHaveBeenNthCalledWith(
        1,
        ROBOT_ID,
        expect.objectContaining({ clientVersion: '1.9.0', cpuPercent: 12.5, uptimeSec: 86_400, cameraFrames: 9000 }),
      );
      expect(server.robots.ingestRobotTelemetryByRobotId).toHaveBeenNthCalledWith(2, ROBOT_ID, { cpuPercent: 5 });
    });

    it('refuses invalid robot tokens and robot messages from browsers', async () => {
      for (const token of ['nonsense', new JwtService({}).sign({ sub: ROBOT_ID, scope: 'user' }, { secret: ROBOT_SECRET })]) {
        const robotSocket = await server.claim(token);
        await robotSocket.next('error', { message: 'Invalid robot authorization' });
        await waitFor(() => robotSocket.closed, () => 'close');
      }
      server.robots.validateRobotAuth.mockResolvedValueOnce(false);
      const revoked = await server.claim();
      await waitFor(() => revoked.closed, () => 'close');
      expect(revoked.closed?.code).toBe(1008);

      const viewer = await server.join('alice');
      viewer.send('robot:telemetry', CLIENT_TELEMETRY);
      viewer.send('robot:actions:pull', {});
      await viewer.next('error', { message: 'Only robot clients can send telemetry' });
      await viewer.next('error', { message: 'Only robot clients can pull actions' });
    });

    it('closes the connection when the claim cannot be processed', async () => {
      server.robots.updateStatus.mockRejectedValueOnce(new Error('database offline'));
      const robotSocket = await server.claim();
      await robotSocket.next('error', { message: 'Claim failed' });
      await waitFor(() => robotSocket.closed, () => 'close');
      expect(robotSocket.closed?.code).toBe(1011);
    });

    it('uses the newest connection and keeps the turn', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      const newer = await server.connectRobot();

      await waitFor(() => robotSocket.closed, () => 'close');
      expect(robotSocket.closed).toEqual({ code: 1012, reason: 'Replaced by newer robot claim' });
      await driver.settle();
      driver.send('control:command', command('forward'));
      await newer.next('control:command', { command: 'forward' });
      expect(driver.all('queue:turn-end')).toEqual([]);
    });

    it('sends queued actions on connecting, on request and as soon as they are created', async () => {
      server.actions.push({ id: '1', type: 'restart_chat', createdAt: 1 });
      const robotSocket = await server.connectRobot();
      await robotSocket.next('robot:actions', { actions: [{ id: '1', type: 'restart_chat', createdAt: 1 }] });

      server.actions.push({ id: '2', type: 'restart_video', createdAt: 2 });
      await server.live.actionQueued(ROBOT_ID, 'restart_video');
      await robotSocket.next('robot:actions', { actions: [{ id: '2', type: 'restart_video', createdAt: 2 }] });

      server.actions.push({ id: '3', type: 'restart_control', createdAt: 3 });
      robotSocket.send('robot:actions:pull', {});
      await robotSocket.next('robot:actions', { actions: [{ id: '3', type: 'restart_control', createdAt: 3 }] });
    });

    it('stops and disconnects a robot that lost its access', async () => {
      const { robotSocket, driver } = await server.drive('alice');

      await server.live.disconnectRobot(ROBOT_ID, 'test');

      await robotSocket.next('control:command', { command: 'stop' });
      await waitFor(() => robotSocket.closed, () => 'close');
      expect(robotSocket.closed).toEqual({ code: 1008, reason: 'Robot access changed' });
      await driver.next('queue:turn-end', { userId: 'alice' });
      await driver.next('robot:status', { status: 'OFFLINE' });
      expect(server.robots.updateStatus).toHaveBeenLastCalledWith(ROBOT_ID, 'OFFLINE');
      expect(server.livekit.removeRobot).toHaveBeenCalledWith(ROBOT_ID);
    });

    it('goes offline and ends the turn and the recording 10 seconds after the robot is gone', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      jest.useFakeTimers({
        doNotFake: ['Date', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate'],
      });
      try {
        const pending = jest.getTimerCount();
        robotSocket.socket.terminate();
        await waitFor(() => jest.getTimerCount() > pending, () => 'the disconnect timer');
        expect(driver.all('queue:turn-end')).toEqual([]);
        await jest.advanceTimersByTimeAsync(10_000);
        await driver.next('queue:turn-end', { userId: 'alice' });
        await driver.next('robot:status', { status: 'OFFLINE' });
        expect(server.livekit.stopRoomRecording).toHaveBeenCalledWith(ROBOT_ID);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('chat and moderation', () => {
    const chat = (content: string) => ({ robotId: ROBOT_ID, content, clientMessageId: crypto.randomUUID() });

    it('delivers a message to the room and the robot', async () => {
      const robotSocket = await server.connectRobot();
      const [writer, reader] = [await server.join('alice'), await server.join(null)];
      const message = chat('hello');
      writer.send('chat:message', message);

      await reader.next('chat:message', { username: 'alice', content: 'hello', clientMessageId: message.clientMessageId });
      expect(await robotSocket.next('control:command', { command: 'chat' })).toEqual(
        expect.objectContaining({
          commandId: expect.any(String),
          value: { message: 'hello', sender: 'alice', anonymous: false },
        }),
      );
    });

    it('tells the sender which message was not delivered', async () => {
      const writer = await server.join('alice');
      const [first, second] = [chat('one'), chat('two')];
      writer.send('chat:message', first);
      writer.send('chat:message', second);
      expect(await writer.next('error')).toEqual({
        code: 'CHAT_NOT_SENT',
        message: 'You are writing too fast. Message not sent.',
        clientMessageId: second.clientMessageId,
      });
    });

    it('bans a driver: robot stops, connection closes, no way back in', async () => {
      const { robotSocket, driver } = await server.drive('alice');
      server.restrictions.set('alice', { action: 'BAN' });
      await server.moderate('mod:ban', 'alice');

      await driver.next('mod:ban', { userId: 'alice' });
      await waitFor(() => driver.closed, () => 'close');
      await robotSocket.next('control:command', { command: 'stop' });
      await waitFor(() => server.livekit.removeViewer.mock.calls.length, () => 'video to end');
      expect(server.livekit.removeViewer).toHaveBeenCalledWith(ROBOT_ID, 'alice');

      const again = await server.visit('alice');
      await again.next('mod:ban', { action: 'BAN' });
      expect(again.all('room:join')).toEqual([]);
      expect(again.all('chat:message')).toEqual([]);
    });
  });

  it('tells viewers when a recording starts and stops', async () => {
    const viewer = await server.join('alice');
    server.live.setRecording(ROBOT_ID, true);
    await viewer.next('robot:recording', { robotId: ROBOT_ID, active: true });
    const later = await server.join('bob');
    expect((await later.next('room:join'))['recording']).toBe(true);
    server.live.setRecording(ROBOT_ID, false);
    await viewer.next('robot:recording', { robotId: ROBOT_ID, active: false });
  });

  it('announces an update, and repeats the same notice when the server stops', async () => {
    const viewer = await server.join('alice');
    const robot = await server.connectRobot();
    const data = { message: 'Back soon', reason: 'update', retryAfterMs: 25_000 };
    await server.redis.publish('ws:system:shutdown', JSON.stringify({ event: 'server:shutdown', data }));
    await viewer.next('server:shutdown', data);
    await robot.next('server:shutdown', data);
    expect(viewer.closed).toBeNull();

    await server.app.get(BotGateway).beforeApplicationShutdown('SIGTERM');
    await waitFor(() => viewer.closed, () => 'close');
    expect(viewer.all('server:shutdown')).toEqual([data, data]);
  });

  it('tells the rooms when messages of a person were removed', async () => {
    const viewer = await server.join('alice');
    server.live.chatRemoved('mallory', ROBOT_ID);
    server.live.chatRemoved('trudy');
    await viewer.next('chat:removed', { userId: 'mallory' });
    await viewer.next('chat:removed', { userId: 'trudy' });

    const message = { id: 'message-1', userId: 'mallory', clientMessageId: null, timestamp: 1 };
    server.live.messageRemoved(ROBOT_ID, message);
    await viewer.next('chat:message-removed', message);
  });

  it('announces a shutdown', async () => {
    const viewer = await server.join('alice');
    await server.app.get(BotGateway).beforeApplicationShutdown('SIGTERM');
    await viewer.next('server:shutdown', { reason: 'maintenance' });
    await waitFor(() => viewer.closed, () => 'close');
    expect(viewer.closed?.code).toBe(1012);
  });
});
