import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { parseJsonRecord } from '../common/json-value';

const measured = z.number().min(0).max(100_000).optional().catch(undefined);
const cameraReportSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  state: z.enum(['off', 'starting', 'live', 'error']),
  width: measured,
  height: measured,
  targetFps: measured,
  fps: measured,
  damagedPercent: measured,
  error: z.string().max(300).optional().catch(undefined),
  paused: z.boolean().optional().catch(undefined),
});

/** Undefined for older robots that do not report their cameras. */
function readCameras(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, 8).flatMap((entry) => cameraReportSchema.safeParse(entry).data ?? []);
}

@Injectable()
export class RobotTelemetryService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: { robot: Pick<PrismaService['robot'], 'findUnique'> },
    @Inject(RedisService) private readonly redis: Pick<RedisService, 'get' | 'lrange' | 'pipeline'>,
  ) {}

  async ingestLogsByRobotId(robotId: string, lines: string[]) {
    if (lines.length === 0) {
      return { ok: true };
    }

    const key = `robot:logs:${robotId}`;
    const now = Date.now();
    const pipeline = this.redis.pipeline();

    for (const line of lines.slice(-100)) {
      pipeline.rpush(key, JSON.stringify({ ts: now, line: line.slice(0, 1000) }));
    }

    pipeline.ltrim(key, -400, -1);
    pipeline.expire(key, 1800);
    await pipeline.exec();
    return { ok: true };
  }

  /** Takes any subset of the known fields. Unknown, null and malformed values are dropped. */
  async ingestTelemetryByRobotId(robotId: string, payload: Readonly<Record<string, unknown>>) {
    const text = (key: string, maxLength: number) => {
      const value = payload[key];
      return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : null;
    };
    const number = (key: string) => {
      const value = payload[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    const percent = (key: string) => {
      const value = number(key);
      return value === null ? null : Math.max(0, Math.min(100, value));
    };
    const count = (key: string) => Math.max(0, Math.floor(number(key) ?? 0));

    const telemetry = {
      ts: Date.now(),
      clientVersion: text('clientVersion', 64),
      gitBranch: text('gitBranch', 128),
      gitCommit: text('gitCommit', 64),
      gitDirty: payload['gitDirty'] === true,
      botpartyStreamerVersion: text('botpartyStreamerVersion', 64) ?? text('streamerVersion', 64),
      pythonVersion: text('pythonVersion', 64),
      cpuPercent: percent('cpuPercent'),
      memoryPercent: percent('memoryPercent'),
      temperatureC: number('temperatureC'),
      uptimeSec: number('uptimeSec') === null ? null : count('uptimeSec'),
      controlConnected: payload['controlConnected'] === true,
      livekitConnected: payload['livekitConnected'] === true,
      commandsReceived: count('commandsReceived'),
      cameraFrames: count('cameraFrames'),
      cameras: readCameras(payload['cameras']),
      emergencyStopped: payload['emergencyStopped'] === true,
      motorProblem: text('motorProblem', 300),
    };

    const latestKey = `robot:telemetry:${robotId}:latest`;
    const historyKey = `robot:telemetry:${robotId}:history`;
    const pipeline = this.redis.pipeline();
    pipeline.set(latestKey, JSON.stringify(telemetry), 'EX', 300);
    pipeline.rpush(historyKey, JSON.stringify(telemetry));
    pipeline.ltrim(historyKey, -300, -1);
    pipeline.expire(historyKey, 60 * 60 * 24);
    await pipeline.exec();

    return { ok: true };
  }

  async getTelemetry(robotId: string, ownerId: string) {
    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: { id: true, ownerId: true },
    });
    if (!robot || robot.ownerId !== ownerId) throw new NotFoundException('Robot not found');

    const latestKey = `robot:telemetry:${robotId}:latest`;
    const historyKey = `robot:telemetry:${robotId}:history`;
    const [latestRaw, historyRaw] = await Promise.all([
      this.redis.get(latestKey),
      this.redis.lrange(historyKey, -120, -1),
    ]);

    const latest = latestRaw ? parseJsonRecord(latestRaw) : null;
    const history = historyRaw
      .map(parseJsonRecord)
      .filter((entry): entry is Record<string, unknown> => entry !== null);

    return { latest, history };
  }

  async getLogs(robotId: string, ownerId: string) {
    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: { id: true, ownerId: true },
    });
    if (!robot || robot.ownerId !== ownerId) throw new NotFoundException('Robot not found');

    const key = `robot:logs:${robotId}`;
    const raw = await this.redis.lrange(key, 0, -1);
    return raw
      .map((entry) => {
        try {
          const parsed = parseJsonRecord(entry);
          if (!parsed || typeof parsed['line'] !== 'string' || !parsed['line']) return null;
          return {
            ts: typeof parsed['ts'] === 'number' ? parsed['ts'] : Date.now(),
            line: parsed['line'],
          };
        } catch {
          return null;
        }
      })
      .filter((entry): entry is { ts: number; line: string } => entry !== null);
  }
}
