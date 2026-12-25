import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { StaffChatPage } from '@botparty/shared';
import { olderThan, toPage } from '../common/before-cursor';
import { assertMayModerate } from '../common/robot-access';
import { LiveRobots } from '../gateway/live-robots';
import { PrismaService } from '../prisma/prisma.service';
import type { RemoveChatDto } from './moderation.dto';
import { StaffLogService, personLabel } from './staff-log.service';
import { ROBOT_REF_SELECT, toRobotRef } from './staff-records';

const PAGE_SIZE = 50;

export interface StaffActor {
  sub: string;
  role: string;
}

@Injectable()
export class StaffChatService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      chatMessage: Pick<PrismaService['chatMessage'], 'findMany' | 'findUnique' | 'updateMany'>;
      robot: Pick<PrismaService['robot'], 'findUnique'>;
      user: Pick<PrismaService['user'], 'findUnique'>;
    },
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'chatRemoved' | 'messageRemoved'>,
    @Inject(StaffLogService) private readonly log: Pick<StaffLogService, 'record'>,
  ) {}

  /** The chat of private robots stays between the owner and the guests. */
  async list(filter: {
    robotId?: string | undefined;
    userId?: string | undefined;
    q?: string | undefined;
    before?: string | undefined;
  }): Promise<StaffChatPage> {
    const { robotId, userId, q } = filter;
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        isSystem: false,
        robot: { visibility: { not: 'PRIVATE' } },
        ...(robotId ? { robotId } : {}),
        ...(userId ? { userId } : {}),
        // % and _ would match anything.
        ...(q ? { content: { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } } : {}),
        ...olderThan(filter.before),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE_SIZE + 1,
      select: {
        id: true,
        content: true,
        createdAt: true,
        deletedAt: true,
        user: { select: { id: true, username: true, displayName: true } },
        robot: { select: ROBOT_REF_SELECT },
      },
    });
    const { page, nextBefore } = toPage(rows, PAGE_SIZE);
    return {
      messages: page.map(({ id, content, createdAt, deletedAt, user, robot }) => ({
        id,
        content,
        createdAt: createdAt.toISOString(),
        removed: deletedAt !== null,
        user,
        robot: toRobotRef(robot),
      })),
      nextBefore,
    };
  }

  /** Removes one message, also from the pages that show it right now. */
  async removeMessage(id: string, staff: StaffActor): Promise<{ removed: 1 }> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id },
      select: {
        robotId: true,
        clientMessageId: true,
        createdAt: true,
        user: { select: { id: true, username: true, displayName: true, role: true } },
        robot: { select: { name: true } },
      },
    });
    if (!message) throw new NotFoundException('Message not found');
    assertMayModerate(staff.role, message.user.role);

    const { count } = await this.prisma.chatMessage.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), deletedById: staff.sub },
    });
    this.live.messageRemoved(message.robotId, {
      id,
      userId: message.user.id,
      clientMessageId: message.clientMessageId,
      timestamp: message.createdAt.getTime(),
    });
    if (count > 0) {
      await this.log.record({
        actorId: staff.sub,
        action: 'remove_message',
        targetType: 'message',
        targetId: id,
        target: `${personLabel(message.user)} on ${message.robot.name}`,
      });
    }
    return { removed: 1 };
  }

  /** Removes everything a person wrote, in one room or in all of them. */
  async removeAll({ userId, robotId }: RemoveChatDto, staff: StaffActor): Promise<{ removed: number }> {
    // Messages of guests are not stored, only open pages show them.
    const isGuest = userId.startsWith('guest:');
    const [person, robot] = await Promise.all([
      isGuest
        ? null
        : this.prisma.user.findUnique({
            where: { id: userId },
            select: { username: true, displayName: true, role: true },
          }),
      robotId ? this.prisma.robot.findUnique({ where: { id: robotId }, select: { name: true } }) : null,
    ]);
    assertMayModerate(staff.role, person?.role);

    const { count: removed } = isGuest
      ? { count: 0 }
      : await this.prisma.chatMessage.updateMany({
          where: { userId, deletedAt: null, ...(robotId ? { robotId } : {}) },
          data: { deletedAt: new Date(), deletedById: staff.sub },
        });
    this.live.chatRemoved(userId, robotId);
    const name = person ? personLabel(person) : isGuest ? `Guest-${userId.slice(6, 12)}` : 'Unknown person';
    await this.log.record({
      actorId: staff.sub,
      action: 'remove_chat',
      targetType: 'user',
      ...(isGuest ? {} : { targetId: userId }),
      target: robot ? `${name} on ${robot.name}` : name,
      detail: isGuest ? null : `${removed} message${removed === 1 ? '' : 's'}`,
    });
    return { removed };
  }
}
