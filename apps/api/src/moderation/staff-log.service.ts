import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { ModerationLogPage } from '@botparty/shared';
import { olderThan, toPage } from '../common/before-cursor';
import { isRecord } from '../common/json-value';
import { PrismaService } from '../prisma/prisma.service';

const PAGE_SIZE = 50;

// The same table also holds payouts, which moderators do not get to see.
const STAFF_ACTIONS = [
  'ban',
  'timeout',
  'unban',
  'remove_from_line',
  'remove_chat',
  'remove_message',
  'take_robot_offline',
  'allow_robot_again',
  'end_turn',
  'clear_line',
  'stop_robot',
  'release_stop',
  'message_owner',
  'message_person',
  'close_report',
  'reopen_report',
  'update_user',
  'delete_user',
  'sign_out_user',
  'update_robot',
  'delete_robot',
  'update_settings',
] as const;

export interface StaffLogInput {
  actorId: string;
  action: (typeof STAFF_ACTIONS)[number];
  targetType?: 'user' | 'robot' | 'report' | 'message';
  targetId?: string;
  /** Readable text, because the person or robot may be gone later. No emails, no message contents. */
  target?: string;
  detail?: string | null | undefined;
}

export function personLabel(person: { username: string; displayName?: string | null }): string {
  const { username, displayName } = person;
  return displayName && displayName !== username ? `${displayName} (${username})` : username;
}

/** What moderators and admins did. */
@Injectable()
export class StaffLogService {
  private readonly logger = new Logger(StaffLogService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: { adminAuditLog: Pick<PrismaService['adminAuditLog'], 'create' | 'findMany'> },
  ) {}

  /** The action has already happened, so a failed entry must not look like a failed action. */
  async record({ actorId, action, targetType, targetId, target, detail }: StaffLogInput): Promise<void> {
    try {
      await this.prisma.adminAuditLog.create({
        data: {
          actorId,
          action,
          targetType: targetType ?? null,
          targetId: targetId ?? null,
          payload: { target: target ?? null, detail: detail || null },
        },
      });
    } catch (error) {
      this.logger.error(`Staff action ${action} by ${actorId} was not logged: ${(error as Error).message}`);
    }
  }

  async list(before?: string): Promise<ModerationLogPage> {
    const rows = await this.prisma.adminAuditLog.findMany({
      where: { action: { in: [...STAFF_ACTIONS] }, ...olderThan(before) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE_SIZE + 1,
      select: {
        id: true,
        createdAt: true,
        action: true,
        payload: true,
        actor: { select: { id: true, username: true, displayName: true } },
      },
    });
    const { page, nextBefore } = toPage(rows, PAGE_SIZE);
    return {
      entries: page.map(({ id, createdAt, action, payload, actor }) => ({
        id,
        createdAt: createdAt.toISOString(),
        actor,
        action,
        target: readText(payload, 'target'),
        detail: readText(payload, 'detail'),
      })),
      nextBefore,
    };
  }
}

function readText(payload: unknown, key: string): string | null {
  const value = isRecord(payload) ? payload[key] : null;
  return typeof value === 'string' ? value : null;
}

@Global()
@Module({ providers: [StaffLogService], exports: [StaffLogService] })
export class StaffLogModule {}
