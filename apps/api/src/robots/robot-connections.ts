import { Injectable, Logger } from '@nestjs/common';

export interface RobotConnectionHandler {
  /** Stops the robot, closes its connection and ends the running turn. */
  disconnectRobot(robotId: string, reason: string): Promise<void> | void;
  /** An action was stored and can be sent to a connected robot right away. */
  actionQueued?(robotId: string, type: string): Promise<void> | void;
}

/** The gateway registers here, because this module cannot depend on it. */
@Injectable()
export class RobotConnections {
  private readonly logger = new Logger(RobotConnections.name);
  private handler: RobotConnectionHandler | null = null;

  register(handler: RobotConnectionHandler) {
    this.handler = handler;
  }

  async disconnectRobot(robotId: string, reason: string): Promise<void> {
    try {
      await this.handler?.disconnectRobot(robotId, reason);
    } catch (error) {
      this.logger.error(`Could not disconnect robot ${robotId}: ${(error as Error).message}`);
    }
  }

  async actionQueued(robotId: string, type: string): Promise<void> {
    try {
      await this.handler?.actionQueued?.(robotId, type);
    } catch (error) {
      this.logger.warn(`Could not send action to robot ${robotId}: ${(error as Error).message}`);
    }
  }
}
