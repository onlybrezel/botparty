import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { BeforeApplicationShutdown, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { Server } from 'ws';
import { WS_EVENTS } from '@botparty/shared';
import { RobotsService } from '../robots/robots.service';
import { SessionsService } from '../sessions/sessions.service';
import { QueueService } from '../queue/queue.service';
import { RedisService } from '../redis/redis.service';
import { ModerationService } from '../moderation/moderation.service';
import { ControlsService } from '../controls/controls.service';
import { AuthService } from '../auth/auth.service';
import { WalletService } from '../wallet/wallet.service';
import { LivekitService } from '../livekit/livekit.service';
import type { WsClient } from './gateway-types';
import { EmergencyStops } from './emergency-stops';
import { LiveRobots, type LiveGateway } from './live-robots';
import { ChatHandler } from './chat.handler';
import { ControlHandler } from './control.handler';
import { GatewayRuntimeSupport } from './gateway-runtime.support';
import { ModerationEnforcerHandler } from './moderation-enforcer.handler';
import { RedisPubSubHandler } from './redis-pubsub.handler';
import { RoomHandler } from './room.handler';
import { RobotRuntimeHandler } from './robot-runtime.handler';
import { TurnHandler } from './turn.handler';
import { FeatureFlagsService } from '../common/feature-flags.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StaffLogService } from '../moderation/staff-log.service';
import { SiteSettingsService } from '../site/site-settings.service';

// Events have their own limits per client. The HTTP limit would count all clients together.
@SkipThrottle()
@WebSocketGateway({
  path: '/ws',
  cors: {
    origin: process.env['CORS_ORIGIN']?.split(',') ?? ['http://localhost:3000'],
  },
})
export class BotGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy, BeforeApplicationShutdown, LiveGateway
{
  @WebSocketServer()
  declare server: Server;

  private readonly logger = new Logger(BotGateway.name);
  private readonly runtime: GatewayRuntimeSupport;
  private readonly emergencyStops: EmergencyStops;
  private readonly lastResetAt = new Map<string, number>();
  private readonly roomHandler: RoomHandler;
  private readonly turnHandler: TurnHandler;
  private readonly moderationEnforcer: ModerationEnforcerHandler;
  private readonly chatHandler: ChatHandler;
  private readonly controlHandler: ControlHandler;
  private readonly redisPubSub: RedisPubSubHandler;
  private readonly robotRuntimeHandler: RobotRuntimeHandler;
  private readonly robotDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private refundTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly robotsService: RobotsService,
    sessionsService: SessionsService,
    private readonly queueService: QueueService,
    redis: RedisService,
    moderationService: ModerationService,
    jwtService: JwtService,
    authService: AuthService,
    controlsService: ControlsService,
    configService: ConfigService,
    walletService: WalletService,
    private readonly livekitService: LivekitService,
    featureFlags: FeatureFlagsService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveRobots,
    site: SiteSettingsService,
    private readonly staffLog: StaffLogService,
  ) {
    this.runtime = new GatewayRuntimeSupport(redis, authService, jwtService, configService, this.logger);
    this.emergencyStops = new EmergencyStops(redis);
    live.attach(this);

    const broadcastToRoom = this.runtime.broadcastToRoom.bind(this.runtime);
    const getOpenRobotClient = this.runtime.getOpenRobotClient.bind(this.runtime);
    const sendToRobot = this.runtime.sendToRobot.bind(this.runtime);
    const buildCommandMetadata = this.runtime.buildCommandMetadata.bind(this.runtime);
    const getRestriction = this.getRestriction.bind(this);
    const currentDriver = live.currentDriver.bind(live);

    this.roomHandler = new RoomHandler(this.runtime, robotsService, {
      getRestriction,
      roomState: async (robotId) => {
        await this.emergencyStops.load(robotId);
        return () => {
          const turn = live.turns.get(robotId);
          const online = Boolean(getOpenRobotClient(robotId)) || this.robotDisconnectTimers.has(robotId);
          return {
            status: online ? (turn ? 'BUSY' : 'ONLINE') : 'OFFLINE',
            emergencyStop: this.emergencyStops.current(robotId),
            recording: live.isRecording(robotId),
            turn: turn
              ? { sessionId: turn.sessionId, userId: turn.userId, username: turn.username, expiresAt: turn.expiresAt }
              : null,
          };
        };
      },
      userLeft: (robotId, userId) => {
        if (currentDriver(robotId) === userId) this.runtime.sendRobotStop(robotId, 'Driver disconnected');
      },
    });
    this.turnHandler = new TurnHandler(
      {
        turns: live.turns,
        isRobotConnected: (robotId) => Boolean(getOpenRobotClient(robotId)),
        isStopped: (robotId) => this.emergencyStops.current(robotId) !== null,
        isInRoom: (robotId, userId) => this.runtime.isInRoom(robotId, userId),
        getRestriction,
        viewerCount: (robotId) => this.runtime.viewerCount(robotId),
        broadcastToRoom,
        sendRobotStop: (robotId, reason) => this.runtime.sendRobotStop(robotId, reason),
      },
      robotsService,
      sessionsService,
      queueService,
      notifications,
    );
    this.moderationEnforcer = new ModerationEnforcerHandler(
      {
        clients: this.runtime.clients,
        currentDriver,
        finishTurn: (robotId, reason) => this.turnHandler.finish(robotId, reason),
        leaveRoom: (client) => this.roomHandler.leaveRoom(client),
        removeViewer: (robotId, userId) => livekitService.removeViewer(robotId, userId),
      },
      queueService,
      moderationService,
      redis,
    );
    this.chatHandler = new ChatHandler(
      {
        broadcastToRoom,
        getOpenRobotClient,
        sendToRobot,
        buildCommandMetadata,
        getRestriction,
        reserveChatMessage: async (actorId, clientMessageId) =>
          (await redis.set(`chat:dedupe:${actorId}:${clientMessageId}`, '1', 'EX', 86_400, 'NX')) === 'OK',
      },
      robotsService,
      moderationService,
      site,
    );
    this.controlHandler = new ControlHandler(
      {
        getOpenRobotClient,
        buildCommandMetadata,
        getRestriction,
        currentDriver,
        currentStop: (robotId) => this.emergencyStops.current(robotId),
        consumeControlCooldown: this.runtime.consumeControlCooldown.bind(this.runtime),
        isRoomModerator: this.runtime.isRoomModerator.bind(this.runtime),
        commandSent: (robotId) => {
          const turn = live.turns.get(robotId);
          if (turn) turn.commands += 1;
        },
      },
      robotsService,
      controlsService,
      walletService,
      featureFlags,
    );
    this.robotRuntimeHandler = new RobotRuntimeHandler(this.runtime, robotsService, {
      robotConnected: (robotId) => this.robotConnected(robotId),
      currentDriver,
      emergencyStop: (robotId, by, userId, asStaff) => {
        if (this.emergencyStop(robotId, by, userId) && asStaff) void this.logStop(robotId, userId);
      },
      robotReportsStopped: (robotId) => this.robotReportsStopped(robotId),
      getRestriction,
    });
    this.redisPubSub = new RedisPubSubHandler(redis, queueService, {
      syncTurn: (robotId) => this.turnHandler.sync(robotId),
      broadcastToRoom,
      enforceModerationEvent: (robotId, payload) => this.moderationEnforcer.enforce(robotId, payload),
      buildModerationSystemMessage: (event, data) => this.moderationEnforcer.buildSystemMessage(event, data),
      announceShutdown: (notice) => this.runtime.announceShutdown(notice),
    });
  }

  async onModuleInit() {
    await this.redisPubSub.start();
    this.runtime.start();
    await this.controlHandler.reconcilePendingCommands();
    this.refundTimer = setInterval(() => {
      void this.controlHandler.reconcilePendingCommands().catch((error: unknown) => {
        this.logger.warn(`Check of paid commands failed: ${(error as Error).message}`);
      });
    }, 60_000);
    this.reconcileTimer = setInterval(() => {
      void this.turnHandler.reconcile().catch((error: unknown) => {
        this.logger.warn(`Queue check failed: ${(error as Error).message}`);
      });
    }, 5_000);
  }

  async onModuleDestroy() {
    this.controlHandler.shutdown();
    this.turnHandler.shutdown();
    this.runtime.stop();
    await this.redisPubSub.stop();
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    if (this.refundTimer) clearInterval(this.refundTimer);
    for (const timer of this.robotDisconnectTimers.values()) clearTimeout(timer);
  }

  async beforeApplicationShutdown(signal?: string) {
    await this.runtime.beforeApplicationShutdown(signal);
  }

  handleConnection(
    client: WsClient,
    request?: {
      headers?: { cookie?: string; 'x-forwarded-for'?: string; origin?: string };
      socket?: { remoteAddress?: string };
    },
  ) {
    this.runtime.handleConnection(client, request);
  }

  handleDisconnect(client: WsClient) {
    this.runtime.handleDisconnect(client, {
      leaveRoom: (socket) => this.roomHandler.leaveRoom(socket),
      scheduleRobotDisconnect: (robotId) => this.scheduleRobotDisconnect(robotId),
    });
  }

  @SubscribeMessage('room:join')
  async handleRoomJoin(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'room:join')) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }

    return this.roomHandler.handleJoin(client, data);
  }

  @SubscribeMessage(WS_EVENTS.ROBOT_CLAIM)
  async handleRobotClaim(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'robot:claim')) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }

    return this.robotRuntimeHandler.handleRobotClaim(client, data);
  }

  @SubscribeMessage(WS_EVENTS.ROBOT_HEARTBEAT)
  handleHeartbeat(@ConnectedSocket() client: WsClient) {
    if (!this.runtime.checkEventRateLimit(client, 'robot:heartbeat')) {
      return { event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } };
    }

    return this.robotRuntimeHandler.handleHeartbeat(client);
  }

  @SubscribeMessage(WS_EVENTS.ROBOT_TELEMETRY)
  async handleTelemetry(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'robot:telemetry')) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }

    return this.robotRuntimeHandler.handleTelemetry(client, data);
  }

  @SubscribeMessage(WS_EVENTS.ROBOT_ACTIONS_PULL)
  async handleRobotActionsPull(@ConnectedSocket() client: WsClient) {
    if (!this.runtime.checkEventRateLimit(client, WS_EVENTS.ROBOT_ACTIONS_PULL)) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }

    return this.robotRuntimeHandler.handleRobotActionsPull(client);
  }

  @SubscribeMessage(WS_EVENTS.CONTROL_EMERGENCY_STOP)
  async handleEmergencyStopMessage(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'estop')) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }

    return this.robotRuntimeHandler.handleEmergencyStopMessage(client, data);
  }

  @SubscribeMessage(WS_EVENTS.CHAT_MESSAGE)
  async handleChatMessage(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'chat')) {
      this.chatHandler.reject(client, data, 'You are writing too fast. Message not sent.');
      return;
    }
    return this.chatHandler.handle(client, data);
  }

  @SubscribeMessage(WS_EVENTS.CONTROL_COMMAND)
  async handleControlCommand(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'control')) {
      client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message: 'Too many requests' } }));
      return;
    }
    return this.controlHandler.handle(client, data);
  }

  @SubscribeMessage(WS_EVENTS.CONTROL_ACK)
  async handleControlAck(@ConnectedSocket() client: WsClient, @MessageBody() data: unknown) {
    if (!this.runtime.checkEventRateLimit(client, 'control')) return;
    return this.controlHandler.handleAck(client, data);
  }

  getRuntimeMetricsSnapshot() {
    return this.runtime.getRuntimeMetricsSnapshot(this.live.turns.size);
  }

  async revalidateAuthenticatedSockets() {
    return this.runtime.revalidateAuthenticatedSockets();
  }

  broadcastToRoom(robotId: string, event: string, data: unknown) {
    this.runtime.broadcastToRoom(robotId, event, data);
  }

  chatRemoved(userId: string, robotId?: string) {
    for (const id of robotId ? [robotId] : this.runtime.rooms.keys()) {
      this.broadcastToRoom(id, WS_EVENTS.CHAT_REMOVED, { userId });
    }
  }

  isInRoom(robotId: string, userId: string) {
    return this.runtime.isInRoom(robotId, userId);
  }

  viewerCount(robotId?: string) {
    return this.runtime.viewerCount(robotId);
  }

  viewers(robotId: string) {
    return this.runtime.viewers(robotId);
  }

  getStop(robotId: string) {
    return this.emergencyStops.load(robotId);
  }

  async stopRobot(robotId: string, by: string, userId: string) {
    await this.emergencyStops.load(robotId);
    return this.emergencyStop(robotId, by, userId);
  }

  async removeFromLine(robotId: string, userId: string) {
    if (this.live.currentDriver(robotId) === userId) await this.turnHandler.finish(robotId, 'clear');
    else await this.queueService.leave(robotId, userId);
  }

  getRestriction(robotId: string, userId: string, ip?: string) {
    return this.moderationEnforcer.getRestriction(robotId, userId, ip);
  }

  async disconnectRobot(robotId: string, reason: string) {
    const robotClient = this.runtime.getOpenRobotClient(robotId);
    const ended = this.turnHandler.end(robotId, 'clear');
    this.runtime.sendRobotStop(robotId, reason);
    this.runtime.robotClients.delete(robotId);
    robotClient?.close(1008, 'Robot access changed');
    await Promise.all([ended, this.markRobotOffline(robotId), this.livekitService.removeRobot(robotId)]);
  }

  async actionQueued(robotId: string, type: string) {
    const robotClient = this.runtime.getOpenRobotClient(robotId);
    if (robotClient) await this.robotRuntimeHandler.sendActions(robotClient);
    if (type !== 'reset_safety') return;

    // The robot has the reset by now, so new commands arrive after it.
    this.lastResetAt.set(robotId, Date.now());
    this.emergencyStops.clear(robotId);
    this.broadcastToRoom(robotId, WS_EVENTS.ROBOT_EMERGENCY_RESET, { robotId });
    await this.turnHandler.sync(robotId);
  }

  /** With a person: only their access changed, the video of the others goes on. */
  async accessChanged(robotId: string, userId?: string) {
    for (const userId of await this.roomHandler.removeRefused(robotId)) {
      await this.removeFromLine(robotId, userId);
    }
    // Everyone still allowed gets a new video token.
    if (userId) await this.livekitService.removeViewer(robotId, userId);
    else await this.livekitService.removeViewers(robotId);
  }

  async accountChanged(userId: string) {
    await this.runtime.revalidateAuthenticatedSockets(userId);
  }

  /** False if the robot was already stopped. */
  private emergencyStop(robotId: string, by: string, userId?: string): boolean {
    const known = this.emergencyStops.current(robotId);
    const state = known ?? { by, at: Date.now() };
    if (!known) {
      this.emergencyStops.set(robotId, state);
      if (userId) void this.tellOwnerAboutStop(robotId, state, userId);
    }
    this.sendEmergencyStop(robotId, state.by);
    void this.turnHandler.finish(robotId, 'emergency-stop');
    this.broadcastToRoom(robotId, WS_EVENTS.ROBOT_EMERGENCY_STOPPED, { robotId, ...state });
    this.logger.warn(`Emergency stop: robot ${robotId} by ${by}`);
    return !known;
  }

  private async logStop(robotId: string, staffId: string) {
    const robot = await this.robotsService.findByIdCached(robotId).catch(() => null);
    if (robot?.ownerId === staffId) return;
    await this.staffLog.record({
      actorId: staffId,
      action: 'stop_robot',
      targetType: 'robot',
      targetId: robotId,
      ...(robot ? { target: robot.name } : {}),
    });
  }

  private async tellOwnerAboutStop(robotId: string, stop: { by: string; at: number }, userId: string) {
    try {
      const robot = await this.robotsService.findByIdCached(robotId);
      if (robot.ownerId === userId) return;
      await this.notifications.publishSafely({
        userId: robot.ownerId,
        kind: 'ROBOT_STOPPED',
        category: 'ROBOT',
        title: `${robot.name} was stopped`,
        body: `${stop.by} pressed the emergency stop. Nobody can drive until you allow it again.`,
        actionUrl: `/dashboard?robot=${robotId}`,
        dedupeKey: `robot-stopped:${robotId}:${stop.at}`,
      });
    } catch (error) {
      this.logger.warn(`Owner of robot ${robotId} was not told about the stop: ${(error as Error).message}`);
    }
  }

  private sendEmergencyStop(robotId: string, by: string) {
    const robotClient = this.runtime.getOpenRobotClient(robotId);
    if (!robotClient) return;
    this.runtime.sendToRobot(robotClient, {
      event: WS_EVENTS.CONTROL_EMERGENCY_STOP,
      data: { reason: `Emergency stop by ${by}`, timestamp: Date.now() },
    });
  }

  private robotReportsStopped(robotId: string) {
    if (this.emergencyStops.current(robotId)) return;
    // This report can be older than the reset.
    if (Date.now() - (this.lastResetAt.get(robotId) ?? 0) < 5_000) return;
    this.emergencyStop(robotId, 'the robot');
  }

  private async robotConnected(robotId: string) {
    clearTimeout(this.robotDisconnectTimers.get(robotId));
    this.robotDisconnectTimers.delete(robotId);
    const robotClient = this.runtime.getOpenRobotClient(robotId);
    const actions = robotClient ? await this.robotRuntimeHandler.sendActions(robotClient) : [];
    if (actions.includes('reset_safety')) this.lastResetAt.set(robotId, Date.now());
    const stop = await this.emergencyStops.load(robotId);
    if (stop) this.sendEmergencyStop(robotId, stop.by);
    void this.livekitService.refreshRecordingState(robotId);
    await this.turnHandler.sync(robotId);
  }

  private scheduleRobotDisconnect(robotId: string) {
    clearTimeout(this.robotDisconnectTimers.get(robotId));
    this.robotDisconnectTimers.set(robotId, setTimeout(() => {
      this.robotDisconnectTimers.delete(robotId);
      if (this.runtime.getOpenRobotClient(robotId)) return;
      void this.turnHandler.end(robotId, 'clear');
      void this.markRobotOffline(robotId);
    }, 10_000));
  }

  private async markRobotOffline(robotId: string) {
    this.broadcastToRoom(robotId, WS_EVENTS.ROBOT_STATUS, { status: 'OFFLINE' });
    void this.livekitService.stopRoomRecording(robotId).catch((error: unknown) => {
      this.logger.warn(`Failed to stop recording for robot ${robotId}: ${(error as Error).message}`);
    });
    await this.robotsService.updateStatus(robotId, 'OFFLINE').catch((error: unknown) => {
      this.logger.warn(`Failed to mark robot ${robotId} offline: ${(error as Error).message}`);
    });
  }
}
