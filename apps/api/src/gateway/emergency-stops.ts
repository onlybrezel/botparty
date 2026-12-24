import { Logger } from '@nestjs/common';
import { parseJsonRecord } from '../common/json-value';
import type { RedisService } from '../redis/redis.service';
import type { EmergencyStop } from './gateway-types';

/** Which robots are stopped. Kept in Redis as well, so a restart does not release a robot. */
export class EmergencyStops {
  private readonly logger = new Logger(EmergencyStops.name);
  private readonly states = new Map<string, EmergencyStop | null>();

  constructor(private readonly redis: Pick<RedisService, 'del' | 'get' | 'set'>) {}

  current(robotId: string): EmergencyStop | null {
    return this.states.get(robotId) ?? null;
  }

  async load(robotId: string): Promise<EmergencyStop | null> {
    if (!this.states.has(robotId)) {
      try {
        const saved = parseJsonRecord((await this.redis.get(this.key(robotId))) ?? 'null');
        if (!this.states.has(robotId)) {
          this.states.set(
            robotId,
            typeof saved?.['by'] === 'string' && typeof saved['at'] === 'number'
              ? { by: saved['by'], at: saved['at'] }
              : null,
          );
        }
      } catch (error) {
        this.logger.warn(`Could not read emergency stop for ${robotId}: ${(error as Error).message}`);
      }
    }
    return this.current(robotId);
  }

  set(robotId: string, state: EmergencyStop) {
    this.states.set(robotId, state);
    this.save(robotId, this.redis.set(this.key(robotId), JSON.stringify(state)));
  }

  clear(robotId: string) {
    this.states.set(robotId, null);
    this.save(robotId, this.redis.del(this.key(robotId)));
  }

  private save(robotId: string, write: Promise<unknown>) {
    write.catch((error: unknown) => {
      this.logger.warn(`Could not save emergency stop for ${robotId}: ${(error as Error).message}`);
    });
  }

  private key(robotId: string) {
    return `robot:emergency-stop:${robotId}`;
  }
}
