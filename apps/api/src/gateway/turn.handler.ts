import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { WS_EVENTS } from '@botparty/shared';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QueueService } from '../queue/queue.service';
import type { RobotsService } from '../robots/robots.service';
import type { SessionsService } from '../sessions/sessions.service';
import type { ActiveTurn, TurnEndReason } from './gateway-types';
import type { Restriction } from './live-robots';

const ABSENT_LIMIT_MS = 10_000;
// After a server start everybody needs a moment to reconnect.
const STARTUP_GRACE_MS = 30_000;

export interface TurnHandlerContext {
  readonly turns: Map<string, ActiveTurn>;
  isRobotConnected(robotId: string): boolean;
  isStopped(robotId: string): boolean;
  isInRoom(robotId: string, userId: string): boolean;
  getRestriction(robotId: string, userId: string): Promise<Restriction | null>;
  viewerCount(robotId: string): number;
  broadcastToRoom(robotId: string, event: string, data: unknown): void;
  sendRobotStop(robotId: string, reason: string): void;
}

type TurnRobots = Pick<RobotsService, 'findById' | 'getAccessPolicy' | 'updateStatus'>;
type TurnSessions = Pick<SessionsService, 'create' | 'end' | 'findActiveForTurnRecovery'>;
type TurnQueue = Pick<QueueService, 'getQueue' | 'leave' | 'listQueuedRobotIds'>;
type TurnNotifications = Pick<NotificationsService, 'publishSafely'>;
type TurnRobot = Awaited<ReturnType<RobotsService['findById']>>;

export class TurnHandler {
  private readonly logger = new Logger(TurnHandler.name);
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly startedAt = Date.now();
  private absentSince = new Map<string, number>();

  constructor(
    private readonly ctx: TurnHandlerContext,
    private readonly robotsService: TurnRobots,
    private readonly sessionsService: TurnSessions,
    private readonly queueService: TurnQueue,
    private readonly notifications: TurnNotifications,
  ) {}

  shutdown() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /** Starts, keeps or ends the turn so that it matches the queue. */
  sync(robotId: string): Promise<void> {
    return this.oneAtATime(robotId, () => this.syncNow(robotId));
  }

  /** Ends the turn and stops the robot at once, then takes the driver out of the queue. */
  async finish(robotId: string, reason: TurnEndReason): Promise<void> {
    const turn = this.ctx.turns.get(robotId);
    if (!turn) return;
    const ended = this.end(robotId, reason);
    await this.oneAtATime(robotId, async () => {
      await ended;
      await this.queueService.leave(robotId, turn.userId);
    });
  }

  /** The right to drive goes first, then the robot is told to stop. */
  async end(robotId: string, reason: TurnEndReason): Promise<void> {
    const turn = this.ctx.turns.get(robotId);
    if (!turn) return;
    this.ctx.turns.delete(robotId);
    clearTimeout(this.timers.get(robotId));
    this.timers.delete(robotId);
    this.ctx.sendRobotStop(robotId, `Turn ended: ${reason}`);
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.SESSION_END, {
      sessionId: turn.sessionId,
      userId: turn.userId,
    });
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.QUEUE_TURN_END, { userId: turn.userId, reason });
    await this.endSession(turn.sessionId, turn);
  }

  /** Runs every few seconds: removes people who left and repairs missed updates. */
  async reconcile(): Promise<void> {
    const now = Date.now();
    const absent = new Map<string, number>();
    for (const robotId of await this.queueService.listQueuedRobotIds()) {
      try {
        for (const { userId } of await this.queueService.getQueue(robotId)) {
          if (now - this.startedAt < STARTUP_GRACE_MS || this.ctx.isInRoom(robotId, userId)) continue;
          const key = `${robotId}:${userId}`;
          const since = this.absentSince.get(key) ?? now;
          absent.set(key, since);
          if (now - since >= ABSENT_LIMIT_MS) await this.queueService.leave(robotId, userId);
        }
        if (this.ctx.isRobotConnected(robotId)) await this.sync(robotId);
      } catch (error) {
        this.logger.warn(`Queue check failed for ${robotId}: ${(error as Error).message}`);
      }
    }
    this.absentSince = absent;
  }

  private async syncNow(robotId: string) {
    const current = this.ctx.turns.get(robotId);
    const robot = await this.robotsService.findById(robotId);
    const next = (await this.queueService.getQueue(robotId))[0];
    // Someone else ended the turn meanwhile and will trigger the next check.
    if (this.ctx.turns.get(robotId) !== current) return;

    if (current) {
      if (this.canDrive(robotId, robot) && next?.userId === current.userId) return;
      await this.end(robotId, this.canDrive(robotId, robot) && next ? 'handoff' : 'clear');
    }

    // Left over from before a restart.
    const open = await this.sessionsService.findActiveForTurnRecovery(robotId);
    const resumed =
      open && open.userId === next?.userId && open.startedAt.getTime() + robot.maxTurnTime > Date.now()
        ? open
        : null;
    if (open && !resumed) await this.endSession(open.id);

    if (!this.ctx.isRobotConnected(robotId)) return;
    if (!next || !this.canDrive(robotId, robot)) {
      if (robot.status !== 'ONLINE' && robot.status !== 'MAINTENANCE') await this.setStatus(robotId, 'ONLINE');
      return;
    }

    const session = resumed ?? (await this.sessionsService.create(robotId, next.userId, randomUUID()));
    if (!this.canDrive(robotId, robot)) {
      await this.endSession(session.id);
      return;
    }

    const startedAt = resumed ? resumed.startedAt.getTime() : Date.now();
    const turn: ActiveTurn = {
      sessionId: session.id,
      userId: next.userId,
      username: next.user.displayName ?? next.user.username,
      startedAt,
      expiresAt: startedAt + robot.maxTurnTime,
      commands: 0,
      peakViewers: this.ctx.viewerCount(robotId),
    };
    this.ctx.turns.set(robotId, turn);
    this.startTimer(robotId, turn);

    const start = this.startMessage(turn, robot);
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.SESSION_START, start);
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.QUEUE_TURN_START, start);
    this.notify(robot, turn, (await this.queueService.getQueue(robotId))[1]?.userId);
    await this.setStatus(robotId, 'BUSY');
  }

  private startTimer(robotId: string, turn: ActiveTurn) {
    this.timers.set(robotId, setTimeout(() => void this.timeUp(robotId, turn), turn.expiresAt - Date.now()));
  }

  private startMessage(turn: ActiveTurn, robot: TurnRobot) {
    return {
      sessionId: turn.sessionId,
      userId: turn.userId,
      username: turn.username,
      expiresAt: turn.expiresAt,
      durationMs: robot.maxTurnTime,
    };
  }

  /** While nobody else waits, the driver keeps going in the same session. */
  private async timeUp(robotId: string, turn: ActiveTurn): Promise<void> {
    const robot = await this.robotToGoOnWith(robotId, turn.userId).catch((error: unknown) => {
      this.logger.warn(`Turn of robot ${robotId} not extended: ${(error as Error).message}`);
      return null;
    });
    // Ended while this was being checked.
    if (this.ctx.turns.get(robotId) !== turn) return;
    if (!robot || !this.canDrive(robotId, robot) || !this.ctx.isInRoom(robotId, turn.userId)) {
      await this.finish(robotId, 'timeout');
      return;
    }
    turn.expiresAt = Date.now() + robot.maxTurnTime;
    turn.peakViewers = Math.max(turn.peakViewers, this.ctx.viewerCount(robotId));
    this.startTimer(robotId, turn);
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.QUEUE_TURN_START, this.startMessage(turn, robot));
  }

  private async robotToGoOnWith(robotId: string, driverId: string): Promise<TurnRobot | null> {
    const robot = await this.robotsService.findById(robotId);
    const { control } = await this.robotsService.getAccessPolicy(robotId);
    if (control === 'DISABLED' && robot.ownerId !== driverId) return null;
    if (await this.ctx.getRestriction(robotId, driverId)) return null;
    const queue = await this.queueService.getQueue(robotId);
    return queue.length === 1 && queue[0]?.userId === driverId ? robot : null;
  }

  private canDrive(robotId: string, robot: Pick<TurnRobot, 'queueMode' | 'status'>) {
    return (
      robot.queueMode !== 'DISABLED'
      && robot.status !== 'MAINTENANCE'
      && this.ctx.isRobotConnected(robotId)
      && !this.ctx.isStopped(robotId)
    );
  }

  private notify(robot: TurnRobot, turn: ActiveTurn, nextUserId?: string) {
    const actionUrl = `/robot/${encodeURIComponent(robot.owner.username)}/${robot.slug}`;
    void this.notifications.publishSafely({
      userId: turn.userId,
      kind: 'TURN_NOW',
      category: 'TURN',
      title: `Your turn on ${robot.name} starts now`,
      body: 'Open the room to drive.',
      actionUrl,
      dedupeKey: `turn-now:${turn.sessionId}`,
    });
    if (!nextUserId) return;
    void this.notifications.publishSafely({
      userId: nextUserId,
      kind: 'TURN_SOON',
      category: 'TURN',
      title: `You are next on ${robot.name}`,
      body: 'Keep the room open.',
      actionUrl,
      dedupeKey: `turn-soon:${robot.id}:${nextUserId}:${turn.sessionId}`,
    });
  }

  private async setStatus(robotId: string, status: 'ONLINE' | 'BUSY') {
    this.ctx.broadcastToRoom(robotId, WS_EVENTS.ROBOT_STATUS, { status });
    await this.robotsService.updateStatus(robotId, status).catch((error: unknown) => {
      this.logger.warn(`Failed to save status ${status} for robot ${robotId}: ${(error as Error).message}`);
    });
  }

  private async endSession(sessionId: string, turn?: ActiveTurn) {
    await this.sessionsService.end(sessionId, turn && { totalCommands: turn.commands, peakViewers: turn.peakViewers })
      .catch((error: unknown) => {
        this.logger.warn(`Failed to end session ${sessionId}: ${(error as Error).message}`);
      });
  }

  private oneAtATime(robotId: string, task: () => Promise<void>): Promise<void> {
    const run = (this.running.get(robotId) ?? Promise.resolve()).then(task).catch((error: unknown) => {
      this.logger.warn(`Turn update failed for robot ${robotId}: ${(error as Error).message}`);
    });
    this.running.set(robotId, run);
    return run.finally(() => {
      if (this.running.get(robotId) === run) this.running.delete(robotId);
    });
  }
}
