import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { LiveRobots } from '../gateway/live-robots';
import { RobotAccessService } from './robot-access.service';
import type { RobotActionPayload } from './robots.types';
import { parseJsonRecord } from '../common/json-value';

@Injectable()
export class RobotActionQueueService {
  private readonly logger = new Logger(RobotActionQueueService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: { robot: Pick<PrismaService['robot'], 'findUnique'> },
    @Inject(RedisService) private readonly redis: Pick<RedisService, 'del' | 'expire' | 'lrange' | 'ltrim' | 'multi' | 'rpush'>,
    @Inject(RobotAccessService) private readonly access: Pick<RobotAccessService, 'getStreamPolicy'>,
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'actionQueued'>,
  ) {}

  async enqueueAction(robotId: string, ownerId: string, payload: RobotActionPayload) {
    const robot = await this.findRobot(robotId);
    if (robot.ownerId !== ownerId) {
      throw new NotFoundException('Robot not found');
    }

    return this.enqueueActionForExistingRobot(robot.id, payload);
  }

  async enqueueActionForRobot(robotId: string, payload: RobotActionPayload) {
    const robot = await this.findRobot(robotId);
    return this.enqueueActionForExistingRobot(robot.id, payload);
  }

  async getPendingActions(robotId: string, ownerId: string) {
    const robot = await this.findRobot(robotId);
    if (robot.ownerId !== ownerId) {
      throw new NotFoundException('Robot not found');
    }

    return {
      robotId,
      actions: await this.readActions(robotId),
    };
  }

  async consumeActionsByRobotId(robotId: string) {
    const robot = await this.findRobot(robotId);
    const key = this.actionKey(robot.id);
    const stream = await this.access.getStreamPolicy(robot.id);
    // In one step, so an action added in between is neither lost nor sent twice.
    const results = await this.redis.multi().lrange(key, 0, -1).del(key).exec();
    const [error, raw] = results?.[0] ?? [new Error('Redis did not run the transaction')];
    if (error) throw error;

    return {
      robotId: robot.id,
      stream,
      actions: this.parseActions(raw as string[]),
    };
  }

  private async enqueueActionForExistingRobot(robotId: string, payload: RobotActionPayload) {
    const key = this.actionKey(robotId);
    const queued = await this.redis.lrange(key, 0, -1);
    const existing = this.parseActions(queued).find((entry) => entry['type'] === payload['type']);

    if (existing) {
      await this.sendNow(robotId, payload.type);
      return {
        id: typeof existing['id'] === 'string' ? existing['id'] : randomBytes(8).toString('hex'),
        type: String(existing['type']),
        createdAt: typeof existing['createdAt'] === 'number' ? existing['createdAt'] : Date.now(),
        alreadyQueued: true,
      };
    }

    const action = {
      id: randomBytes(8).toString('hex'),
      type: payload.type,
      durationSec: payload.durationSec,
      createdAt: Date.now(),
      alreadyQueued: false,
    };

    if (payload.type === 'set_log_stream') {
      await this.redis.del(`robot:logs:${robotId}`);
    }

    await this.redis.rpush(key, JSON.stringify(action));
    await this.redis.ltrim(key, -50, -1);
    await this.redis.expire(key, 900);
    await this.sendNow(robotId, payload.type);
    return action;
  }

  private async sendNow(robotId: string, type: string) {
    await this.live.actionQueued(robotId, type).catch((error: unknown) => {
      this.logger.warn(`Action ${type} for robot ${robotId} stays queued: ${(error as Error).message}`);
    });
  }

  private async findRobot(robotId: string) {
    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: { id: true, ownerId: true },
    });
    if (!robot) {
      throw new NotFoundException('Robot not found');
    }

    return robot;
  }

  private async readActions(robotId: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.redis.lrange(this.actionKey(robotId), 0, -1);
    return this.parseActions(raw);
  }

  private parseActions(raw: string[]): Array<Record<string, unknown>> {
    return raw
      .map(parseJsonRecord)
      .filter((entry): entry is Record<string, unknown> => entry !== null);
  }

  private actionKey(robotId: string): string {
    return `robot:actions:${robotId}`;
  }
}
