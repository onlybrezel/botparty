import { WS_EVENTS, WS_MIN_SUPPORTED_PROTOCOL_VERSION, WS_PROTOCOL_VERSION } from '@botparty/shared';
import { isStaffRole } from '../common/robot-access';
import type { RobotsService } from '../robots/robots.service';
import {
  emergencyStopSchema,
  robotClaimSchema,
  robotTelemetrySchema,
} from './gateway-payloads';
import type { GatewayRuntimeSupport } from './gateway-runtime.support';
import type { WsClient } from './gateway-types';
import type { Restriction } from './live-robots';

type RobotRuntimeSupportPort = Pick<
  GatewayRuntimeSupport,
  | 'broadcastToRoom'
  | 'isRoomModerator'
  | 'parseWsPayload'
  | 'recordRobotHeartbeat'
  | 'resolveRobotSocketIdentity'
  | 'robotClients'
  | 'sendToRobot'
> & { logger: Pick<GatewayRuntimeSupport['logger'], 'debug' | 'error' | 'log' | 'warn'> };
type RobotRuntimeRobotsPort = Pick<
  RobotsService,
  | 'consumeActionsByRobotId'
  | 'findByIdCached'
  | 'getAccessPolicy'
  | 'ingestRobotTelemetryByRobotId'
  | 'touchHeartbeat'
  | 'updateStatus'
  | 'validateRobotAuth'
>;

export interface RobotRuntimeContext {
  /** The robot is connected: restore its stop state and give it a driver */
  robotConnected(robotId: string): Promise<void>;
  currentDriver(robotId: string): string | null;
  emergencyStop(robotId: string, by: string, userId: string, asStaff: boolean): void;
  /** The robot reports that it is locked although we did not know about it */
  robotReportsStopped(robotId: string): void;
  getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null>;
}

export class RobotRuntimeHandler {
  private lastHeartbeatPersistenceWarningAt = 0;

  constructor(
    private readonly runtime: RobotRuntimeSupportPort,
    private readonly robotsService: RobotRuntimeRobotsPort,
    private readonly ctx: RobotRuntimeContext,
  ) {}

  async handleRobotClaim(client: WsClient, data: unknown) {
    const parsed = this.runtime.parseWsPayload(client, data, robotClaimSchema, 'Invalid robot claim payload');
    if (!parsed) return;

    try {
      const identity = this.runtime.resolveRobotSocketIdentity(parsed.robotAuthToken);
      if (
        !identity
        || !(await this.robotsService.validateRobotAuth(
          identity.robotId,
          identity.deviceHash,
          identity.tokenVersion,
        ))
      ) {
        this.sendError(client, 'Invalid robot authorization');
        client.close(1008, 'Invalid robot authorization');
        return;
      }
      const robot = await this.robotsService.findByIdCached(identity.robotId);

      // The newest connection wins.
      const previous = this.runtime.robotClients.get(robot.id);
      client.isRobot = true;
      client.robotId = robot.id;
      this.runtime.robotClients.set(robot.id, client);
      if (previous && previous !== client) previous.close(1012, 'Replaced by newer robot claim');

      await this.robotsService.updateStatus(robot.id, 'ONLINE');
      this.runtime.broadcastToRoom(robot.id, WS_EVENTS.ROBOT_STATUS, { status: 'ONLINE' });
      this.runtime.sendToRobot(client, {
        event: WS_EVENTS.ROBOT_CLAIM,
        data: {
          success: true,
          robotId: robot.id,
          protocolVersion: WS_PROTOCOL_VERSION,
          minProtocolVersion: WS_MIN_SUPPORTED_PROTOCOL_VERSION,
          clientProtocolVersion: parsed.protocolVersion,
        },
      });
      this.runtime.logger.log(`Robot claimed: ${robot.name} (${robot.id})`);
      await this.ctx.robotConnected(robot.id);
    } catch (err) {
      this.runtime.logger.error('Robot claim error', err);
      this.sendError(client, 'Claim failed');
      client.close(1011, 'Claim failed');
    }
  }

  handleHeartbeat(client: WsClient) {
    if (client.robotId) {
      this.runtime.recordRobotHeartbeat(client.robotId);
      this.robotsService.touchHeartbeat(client.robotId).catch((error: unknown) => {
        const now = Date.now();
        if (now - this.lastHeartbeatPersistenceWarningAt >= 60_000) {
          this.lastHeartbeatPersistenceWarningAt = now;
          this.runtime.logger.warn(`Robot heartbeat persistence unavailable: ${(error as Error).message}`);
        }
      });
    }
    return { event: WS_EVENTS.ROBOT_HEARTBEAT, data: { ts: Date.now() } };
  }

  async handleTelemetry(client: WsClient, data: unknown) {
    if (!client.isRobot || !client.robotId) {
      this.sendError(client, 'Only robot clients can send telemetry');
      return;
    }
    const parsed = this.runtime.parseWsPayload(client, data, robotTelemetrySchema, 'Invalid telemetry payload');
    if (!parsed) return;

    if (parsed.emergencyStopped) this.ctx.robotReportsStopped(client.robotId);
    try {
      await this.robotsService.ingestRobotTelemetryByRobotId(client.robotId, parsed);
    } catch (err) {
      this.runtime.logger.warn(`Telemetry ingest failed for robot ${client.robotId}: ${(err as Error).message}`);
    }
  }

  async handleRobotActionsPull(client: WsClient) {
    if (!client.isRobot || !client.robotId) {
      this.sendError(client, 'Only robot clients can pull actions');
      return;
    }
    await this.sendActions(client);
  }

  /** Sends everything that is queued and returns the action types. */
  async sendActions(client: WsClient): Promise<unknown[]> {
    if (!client.robotId) return [];
    try {
      const payload = await this.robotsService.consumeActionsByRobotId(client.robotId);
      this.runtime.sendToRobot(client, { event: WS_EVENTS.ROBOT_ACTIONS, data: payload });
      return payload.actions.map((action) => action['type']);
    } catch (err) {
      this.runtime.logger.error('Failed to send robot actions', err);
      return [];
    }
  }

  async handleEmergencyStopMessage(client: WsClient, data: unknown) {
    const parsed = this.runtime.parseWsPayload(client, data, emergencyStopSchema, 'Invalid emergency stop payload');
    if (!parsed) return;
    const { robotId } = parsed;

    if (client.watchingRobotId !== robotId || !client.userId) {
      this.sendError(client, 'Join the room before using the emergency stop');
      return;
    }
    if (!(await this.canStop(client, robotId, client.userId))) {
      this.sendError(client, 'Only the driver, the owner and moderators can use the emergency stop');
      return;
    }
    this.ctx.emergencyStop(robotId, client.username ?? 'Guest', client.userId, isStaffRole(client.role));
  }

  private async canStop(client: WsClient, robotId: string, userId: string): Promise<boolean> {
    if (this.ctx.currentDriver(robotId) === userId) return true;
    const robot = await this.robotsService.findByIdCached(robotId);
    if (this.runtime.isRoomModerator(client, robot.ownerId)) return true;
    // Without a queue everyone who may drive is a driver.
    if (robot.queueMode !== 'DISABLED') return false;
    const { control } = await this.robotsService.getAccessPolicy(robotId);
    if (control === 'DISABLED' || (control === 'AUTHENTICATED' && client.isGuest)) return false;
    return !(await this.ctx.getRestriction(robotId, userId, client.remoteIp));
  }

  private sendError(client: WsClient, message: string) {
    client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message } }));
  }
}
