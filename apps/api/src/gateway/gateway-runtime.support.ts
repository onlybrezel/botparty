import { randomUUID } from 'node:crypto';
import type { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { WS_EVENTS } from '@botparty/shared';
import type { JwtPayload } from '@botparty/shared';
import { WebSocket } from 'ws';
import type { ZodTypeAny } from 'zod';
import type { AuthService } from '../auth/auth.service';
import { getAccessCookieName, parseCookie } from '../auth/auth.cookies';
import { isStaffRole } from '../common/robot-access';
import type { RedisService } from '../redis/redis.service';
import { GuestSocketHandler } from './guest-socket.handler';
import { resolveClientIp } from './client-ip';
import type { CommandMetadata, PresenceRecord, WsClient } from './gateway-types';
import { checkWsEventRateLimit } from './gateway-rate-limit';

const WS_AUTH_REVALIDATE_INTERVAL_MS = 120_000;
// A connection that does not answer within one interval is closed.
const PING_INTERVAL_MS = 10_000;
const VIEWER_COUNT_TTL_SEC = 90;
const ANNOUNCEMENT_VALID_MS = 10 * 60_000;

type GatewayConnectionRequest = {
  headers?: { cookie?: string; origin?: string; 'x-forwarded-for'?: string };
  socket?: { remoteAddress?: string };
};

export class GatewayRuntimeSupport {
  readonly clients = new Map<string, WsClient>();
  readonly robotClients = new Map<string, WsClient>();
  readonly rooms = new Map<string, Set<string>>();
  readonly guestSockets = new GuestSocketHandler();

  private readonly controlCooldowns = new Map<string, number>();
  private readonly allowedWsOrigins: Set<string>;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;
  private authRevalidationInterval: ReturnType<typeof setInterval> | null = null;
  private authRevalidationInFlight = false;
  private lastRedisWarningAt = 0;
  private shuttingDown = false;
  private announced: { notice: Record<string, unknown>; at: number } | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    readonly logger: Logger,
  ) {
    this.allowedWsOrigins = new Set(
      (this.configService.get<string>('CORS_ORIGIN') ?? 'http://localhost:3000')
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    );
  }

  start() {
    this.pingInterval = setInterval(() => this.pingClients(), PING_INTERVAL_MS);
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, expiresAt] of this.controlCooldowns) {
        if (expiresAt <= now) this.controlCooldowns.delete(key);
      }
      for (const robotId of this.rooms.keys()) this.saveViewerCount(robotId);
    }, 30_000);
    this.authRevalidationInterval = setInterval(() => {
      void this.revalidateAuthenticatedSockets();
    }, WS_AUTH_REVALIDATE_INTERVAL_MS);
  }

  stop() {
    for (const timer of [this.pingInterval, this.cleanupInterval, this.authRevalidationInterval]) {
      if (timer) clearInterval(timer);
    }
  }

  pingClients() {
    for (const client of this.clients.values()) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (client.isAlive === false) {
        client.terminate?.();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch (error) {
        this.logger.debug(`WebSocket ping failed for ${client.id}: ${String(error)}`);
      }
    }
  }

  checkEventRateLimit(client: WsClient, eventType = 'generic'): boolean {
    return checkWsEventRateLimit(client, eventType === WS_EVENTS.ROBOT_ACTIONS_PULL ? 'robotActionsPull' : eventType);
  }

  handleConnection(client: WsClient, request?: GatewayConnectionRequest) {
    const origin = request?.headers?.origin?.trim();
    if (origin && this.allowedWsOrigins.size > 0 && !this.allowedWsOrigins.has(origin)) {
      this.logger.warn(`Rejected websocket connection from disallowed origin: ${origin}`);
      try {
        client.close(1008, 'Origin not allowed');
      } catch (error) {
        this.logger.debug(`Failed to close origin-rejected WebSocket: ${String(error)}`);
      }
      return;
    }

    client.id = crypto.randomUUID();
    client.cookieHeader = request?.headers?.cookie;
    client.remoteIp = resolveClientIp(
      request?.headers?.['x-forwarded-for'],
      request?.socket?.remoteAddress,
    );
    client.on?.('pong', () => {
      client.isAlive = true;
    });
    this.clients.set(client.id, client);
    this.logger.debug(`Client connected: ${client.id}`);
  }

  handleDisconnect(
    client: WsClient,
    context: {
      leaveRoom(client: WsClient): void;
      scheduleRobotDisconnect(robotId: string): void;
    },
  ) {
    this.clients.delete(client.id);
    this.guestSockets.unregister(client);

    context.leaveRoom(client);

    if (!client.isRobot || !client.robotId) {
      return;
    }

    const activeRobotClient = this.robotClients.get(client.robotId);
    if (activeRobotClient !== client) {
      this.logger.debug(`Stale robot socket disconnected: ${client.robotId}`);
      return;
    }

    this.robotClients.delete(client.robotId);
    if (this.shuttingDown) {
      this.logger.log(`Robot realtime socket closed during shutdown: ${client.robotId}`);
      return;
    }

    context.scheduleRobotDisconnect(client.robotId);
    this.logger.log(`Robot disconnected; grace period started: ${client.robotId}`);
  }

  async revalidateAuthenticatedSockets(userId?: string) {
    if (this.shuttingDown) return;
    if (userId) return this.revalidate(userId);
    if (this.authRevalidationInFlight) return;

    this.authRevalidationInFlight = true;
    try {
      await this.revalidate();
    } finally {
      this.authRevalidationInFlight = false;
    }
  }

  private async revalidate(userId?: string) {
    for (const client of this.clients.values()) {
      if (client.readyState !== WebSocket.OPEN || client.isRobot || client.isGuest || !client.userId) continue;
      if (userId && client.userId !== userId) continue;

      try {
        const authPayload = await this.resolveSocketUser(client.authAccessToken, client.cookieHeader);
        if (!authPayload || authPayload.sub !== client.userId) {
          this.logger.debug(`Closing websocket client with expired or revoked auth: ${client.id}`);
          try {
            client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Invalid session token' } }));
          } catch (error) {
            this.logger.debug(`Failed to notify revoked WebSocket ${client.id}: ${String(error)}`);
          }
          try {
            client.close(1008, 'Invalid session token');
          } catch (error) {
            this.logger.debug(`Failed to close revoked WebSocket ${client.id}: ${String(error)}`);
          }
          continue;
        }

        client.username = authPayload.username;
        client.role = authPayload.role;
      } catch (err) {
        this.logger.warn(`Failed to revalidate websocket auth for ${client.id}: ${(err as Error).message}`);
      }
    }
  }

  /** An update is about to start. The connections stay open until the server really stops. */
  announceShutdown(notice: Record<string, unknown>) {
    this.announced = { notice, at: Date.now() };
    this.sendToAll({ event: WS_EVENTS.SERVER_SHUTDOWN, data: notice });
  }

  private sendToAll(message: unknown) {
    const payload = JSON.stringify(message);
    for (const client of this.clients.values()) {
      if (client.readyState !== WebSocket.OPEN) {
        continue;
      }

      try {
        client.send(payload);
      } catch (error) {
        this.logger.debug(`Failed to notify WebSocket ${client.id} during shutdown: ${String(error)}`);
      }
    }
  }

  async beforeApplicationShutdown(signal?: string) {
    if (this.shuttingDown) {
      return;
    }

    this.shuttingDown = true;
    const reason = signal === 'SIGTERM' ? 'maintenance' : 'restart';
    const retryAfterMs = 12000;
    const message =
      reason === 'maintenance'
        ? 'Server maintenance in progress. Reconnecting soon...'
        : 'Realtime connection is restarting. Reconnecting soon...';

    this.logger.warn(`WebSocket gateway shutting down${signal ? ` (${signal})` : ''}`);

    const own = { message, reason, retryAfterMs, signal: signal ?? null, ts: Date.now() };
    // The announced pause fits the update, the usual one would be too short.
    const announced = this.announced && Date.now() - this.announced.at < ANNOUNCEMENT_VALID_MS;
    this.sendToAll({ event: WS_EVENTS.SERVER_SHUTDOWN, data: announced ? this.announced?.notice : own });

    await new Promise((resolve) => setTimeout(resolve, 150));

    for (const client of this.clients.values()) {
      if (client.readyState !== WebSocket.OPEN) {
        continue;
      }

      try {
        client.close(1012, 'Server restarting');
      } catch (error) {
        this.logger.debug(`Failed to close WebSocket ${client.id} during shutdown: ${String(error)}`);
      }
    }
  }

  broadcastToRoom(robotId: string, event: string, data: unknown, excludeClientId?: string) {
    const message = JSON.stringify({ event, data });
    for (const clientId of this.rooms.get(robotId) ?? []) {
      if (clientId === excludeClientId) continue;
      const client = this.clients.get(clientId);
      if (client?.readyState === WebSocket.OPEN) client.send(message);
    }
  }

  isInRoom(robotId: string, userId: string): boolean {
    for (const clientId of this.rooms.get(robotId) ?? []) {
      if (this.clients.get(clientId)?.userId === userId) return true;
    }
    return false;
  }

  viewerCount(robotId?: string): number {
    if (robotId) return this.rooms.get(robotId)?.size ?? 0;
    return [...this.rooms.values()].reduce((sum, room) => sum + room.size, 0);
  }

  viewers(robotId: string): PresenceRecord[] {
    const viewers = new Map<string, PresenceRecord>();
    for (const clientId of this.rooms.get(robotId) ?? []) {
      const client = this.clients.get(clientId);
      if (!client?.userId || viewers.has(client.userId)) continue;
      viewers.set(client.userId, {
        userId: client.userId,
        username: client.username ?? 'Guest',
        joinedAt: client.joinedAt ?? Date.now(),
      });
    }
    return [...viewers.values()];
  }

  /** The robot lists read the number of viewers from Redis. */
  saveViewerCount(robotId: string) {
    this.redis
      .set(`robot:viewer-count:${robotId}`, String(this.viewerCount(robotId)), 'EX', VIEWER_COUNT_TTL_SEC)
      .catch((error: unknown) => this.warnRedisUnavailable(error as Error));
  }

  getOpenRobotClient(robotId: string): WsClient | undefined {
    const robotClient = this.robotClients.get(robotId);
    return robotClient?.readyState === WebSocket.OPEN ? robotClient : undefined;
  }

  async resolveSocketUser(accessToken?: string, cookieHeader?: string): Promise<JwtPayload | null> {
    const token = accessToken?.trim() || parseCookie(cookieHeader, getAccessCookieName(this.configService));
    if (!token) {
      return null;
    }

    return this.authService.resolveValidAccessTokenPayload(token);
  }

  resolveRobotSocketIdentity(robotAuthToken?: string): { robotId: string; deviceHash: string; tokenVersion: number } | null {
    const token = robotAuthToken?.trim();
    if (!token) {
      return null;
    }

    try {
      const payload = this.jwtService.verify<{ sub?: string; scope?: string; deviceHash?: string; tokenVersion?: number }>(token, {
        secret: this.configService.getOrThrow<string>('ROBOT_JWT_SECRET'),
      });
      if (payload.scope !== 'robot' || typeof payload.sub !== 'string' || !payload.sub.trim()) {
        return null;
      }
      if (typeof payload.deviceHash !== 'string' || !/^[a-f0-9]{64}$/i.test(payload.deviceHash)) {
        return null;
      }
      if (typeof payload.tokenVersion !== 'number' || !Number.isInteger(payload.tokenVersion)) return null;
      return { robotId: payload.sub, deviceHash: payload.deviceHash, tokenVersion: payload.tokenVersion };
    } catch {
      return null;
    }
  }

  parseWsPayload<TSchema extends ZodTypeAny>(
    client: WsClient,
    payload: unknown,
    schema: TSchema,
    errorMessage: string,
  ): TSchema['_output'] | null {
    const result = schema.safeParse(payload);
    if (result.success) {
      return result.data;
    }

    this.logger.debug(`${errorMessage}: ${result.error.issues.map((issue) => issue.message).join('; ')}`);
    client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: errorMessage } }));
    return null;
  }

  isRoomModerator(client: WsClient, ownerId?: string | null): boolean {
    return Boolean((ownerId && client.userId && client.userId === ownerId) || isStaffRole(client.role));
  }

  consumeControlCooldown(client: WsClient, robotId: string, command: string, cooldownMs: number): boolean {
    if (cooldownMs <= 0) return true;
    const key = `${robotId}:${client.userId ?? client.id}:${command.toLowerCase()}`;
    const now = Date.now();
    if ((this.controlCooldowns.get(key) ?? 0) > now) return false;
    this.controlCooldowns.set(key, now + cooldownMs);
    return true;
  }

  buildCommandMetadata(client: WsClient, robotId: string, ownerId?: string | null): CommandMetadata {
    const isRobotOwner = Boolean(ownerId) && Boolean(client.userId) && client.userId === ownerId;
    const isSiteAdmin = client.role === 'ADMIN';
    const isSiteModerator = isStaffRole(client.role) && !isSiteAdmin;
    return {
      user: {
        id: client.userId ?? null,
        username: client.username ?? null,
        role: client.role ?? null,
        isGuest: Boolean(client.isGuest),
        isRobotOwner,
        isSiteAdmin,
        isSiteModerator,
      },
      robotId,
      source: 'gateway',
    };
  }

  recordRobotHeartbeat(robotId: string) {
    this.redis
      .set(`robot:heartbeat:${robotId}`, Date.now().toString(), 'EX', 30)
      .catch((error: unknown) => this.warnRedisUnavailable(error as Error));
  }

  private warnRedisUnavailable(error: Error) {
    const now = Date.now();
    if (now - this.lastRedisWarningAt < 60_000) return;
    this.lastRedisWarningAt = now;
    this.logger.warn(`Redis unavailable: ${error.message}`);
  }

  sendRobotStop(robotId: string, reason: string) {
    const robotClient = this.getOpenRobotClient(robotId);
    if (!robotClient) {
      return;
    }

    this.sendToRobot(robotClient, {
        event: WS_EVENTS.CONTROL_COMMAND,
        data: {
          commandId: randomUUID(),
          command: 'stop',
          value: { reason },
          metadata: {
            user: {
              id: null,
              username: 'system',
              role: 'SYSTEM',
              isGuest: false,
              isRobotOwner: false,
              isSiteAdmin: false,
              isSiteModerator: false,
            },
            robotId,
            source: 'system',
          } satisfies CommandMetadata,
          timestamp: Date.now(),
        },
      });
  }

  /** A failed send must not keep the caller from ending the turn. */
  sendToRobot(robotClient: WsClient, message: unknown) {
    try {
      robotClient.send(JSON.stringify(message));
    } catch (error) {
      this.logger.warn(`Failed to send to robot ${robotClient.robotId}: ${(error as Error).message}`);
    }
  }

  getRuntimeMetricsSnapshot(activeTurns: number) {
    let roomMemberships = 0;
    for (const members of this.rooms.values()) {
      roomMemberships += members.size;
    }

    return {
      connectedClients: this.clients.size,
      connectedRobotClients: this.robotClients.size,
      activeRooms: this.rooms.size,
      roomMemberships,
      activeTurns,
      controlCooldowns: this.controlCooldowns.size,
    };
  }
}
