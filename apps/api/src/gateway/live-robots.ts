import { Global, Injectable, Module } from '@nestjs/common';
import { WS_EVENTS } from '@botparty/shared';
import type { ActiveTurn, EmergencyStop, PresenceRecord } from './gateway-types';

export interface Restriction {
  action?: unknown;
}

export interface LiveGateway {
  broadcastToRoom(robotId: string, event: string, data: unknown): void;
  chatRemoved(userId: string, robotId?: string): void;
  isInRoom(robotId: string, userId: string): boolean;
  viewerCount(robotId?: string): number;
  viewers(robotId: string): PresenceRecord[];
  getStop(robotId: string): Promise<EmergencyStop | null>;
  stopRobot(robotId: string, by: string, userId: string): Promise<boolean>;
  removeFromLine(robotId: string, userId: string): Promise<void>;
  getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null>;
  disconnectRobot(robotId: string, reason: string): Promise<void>;
  actionQueued(robotId: string, type: string): Promise<void>;
  accessChanged(robotId: string, userId?: string): Promise<void>;
  accountChanged(userId: string): Promise<void>;
}

/** What is going on right now, for services that cannot depend on the gateway itself. */
@Injectable()
export class LiveRobots {
  readonly turns = new Map<string, ActiveTurn>();
  private readonly recording = new Set<string>();
  private gateway: LiveGateway | null = null;

  attach(gateway: LiveGateway) {
    this.gateway = gateway;
  }

  currentDriver(robotId: string): string | null {
    return this.turns.get(robotId)?.userId ?? null;
  }

  isInRoom(robotId: string, userId: string): boolean {
    return this.gateway?.isInRoom(robotId, userId) ?? false;
  }

  /** Open pages of one robot, or of all robots. */
  viewerCount(robotId?: string): number {
    return this.gateway?.viewerCount(robotId) ?? 0;
  }

  /** Everyone in the room once, guests too. */
  viewers(robotId: string): PresenceRecord[] {
    return this.gateway?.viewers(robotId) ?? [];
  }

  /** Who pressed the emergency stop that is still active. */
  async stoppedBy(robotId: string): Promise<string | null> {
    return (await this.gateway?.getStop(robotId))?.by ?? null;
  }

  /** Emergency stop. False if the robot was already stopped. */
  async stopRobot(robotId: string, by: string, userId: string): Promise<boolean> {
    return (await this.gateway?.stopRobot(robotId, by, userId)) ?? false;
  }

  /** Takes a person out of the queue. If they are driving, the turn ends and the next one begins. */
  async removeFromLine(robotId: string, userId: string): Promise<void> {
    await this.gateway?.removeFromLine(robotId, userId);
  }

  /** Active ban or timeout. Guests are also recognised by their address. */
  async getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null> {
    return (await this.gateway?.getRestriction(robotId, userId, ip)) ?? null;
  }

  /** Stops the robot and closes its connection, for a new claim token or a robot taken offline. */
  async disconnectRobot(robotId: string, reason: string): Promise<void> {
    await this.gateway?.disconnectRobot(robotId, reason);
  }

  /** Call after storing an action: sends it to a connected robot at once. */
  async actionQueued(robotId: string, type: string): Promise<void> {
    await this.gateway?.actionQueued(robotId, type);
  }

  /** Call after changing who may enter: everyone else leaves the room, the queue and the video. */
  async accessChanged(robotId: string, userId?: string): Promise<void> {
    await this.gateway?.accessChanged(robotId, userId);
  }

  /** Call after switching off, deleting or changing an account: checks its open connections at once. */
  async accountChanged(userId: string): Promise<void> {
    await this.gateway?.accountChanged(userId);
  }

  /** Call after deleting messages of a person. Without a robot every open room is told. */
  chatRemoved(userId: string, robotId?: string) {
    this.gateway?.chatRemoved(userId, robotId);
  }

  /** Call after deleting one message. */
  messageRemoved(
    robotId: string,
    message: { id: string; userId: string; clientMessageId: string | null; timestamp: number },
  ) {
    this.gateway?.broadcastToRoom(robotId, WS_EVENTS.CHAT_MESSAGE_REMOVED, message);
  }

  isRecording(robotId: string): boolean {
    return this.recording.has(robotId);
  }

  setRecording(robotId: string, active: boolean) {
    if (this.recording.has(robotId) === active) return;
    if (active) this.recording.add(robotId);
    else this.recording.delete(robotId);
    this.gateway?.broadcastToRoom(robotId, WS_EVENTS.ROBOT_RECORDING, { robotId, active });
  }
}

@Global()
@Module({ providers: [LiveRobots], exports: [LiveRobots] })
export class LiveRobotsModule {}
