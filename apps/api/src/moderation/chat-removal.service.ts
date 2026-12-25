import { Inject, Injectable } from '@nestjs/common';
import { LiveRobots } from '../gateway/live-robots';
import { PrismaService } from '../prisma/prisma.service';
import type { RemoveChatDto } from './moderation.dto';

@Injectable()
export class ChatRemovalService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      adminAuditLog: Pick<PrismaService['adminAuditLog'], 'create'>;
      chatMessage: Pick<PrismaService['chatMessage'], 'updateMany'>;
    },
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'chatRemoved'>,
  ) {}

  /** Removes everything a person wrote, in one room or in all of them. */
  async remove({ userId, robotId }: RemoveChatDto, staffId: string): Promise<{ removed: number }> {
    // Messages of guests are not stored, only open pages show them.
    const isGuest = userId.startsWith('guest:');
    const { count: removed } = isGuest
      ? { count: 0 }
      : await this.prisma.chatMessage.updateMany({
          where: { userId, deletedAt: null, ...(robotId ? { robotId } : {}) },
          data: { deletedAt: new Date(), deletedById: staffId },
        });
    this.live.chatRemoved(userId, robotId);
    await this.prisma.adminAuditLog.create({
      data: {
        actorId: staffId,
        action: 'remove_chat',
        targetType: 'user',
        targetId: isGuest ? null : userId,
        payload: { userId, robotId: robotId ?? null, removed },
      },
    });
    return { removed };
  }
}
