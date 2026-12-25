import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

/** Marks links that put people on the list. Codes of “People with the link” never do that. */
const JOIN_PREFIX = 'join-';

export const isJoinCode = (code: string | null | undefined) => code?.startsWith(JOIN_PREFIX) ?? false;

@Injectable()
export class RobotInviteService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: { robot: Pick<PrismaService['robot'], 'findUnique' | 'update'> },
  ) {}

  async generateUniqueInviteCode(accessMode = 'LINK_ONLY'): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const inviteCode = `${accessMode === 'ALLOWED_USERS' ? JOIN_PREFIX : ''}${randomBytes(12).toString('hex')}`;
      const existing = await this.prisma.robot.findUnique({
        where: { inviteCode },
        select: { id: true },
      });

      if (!existing) {
        return inviteCode;
      }
    }

    throw new Error('Failed to generate unique invite code');
  }

  async resolveInviteCode(input: {
    currentAccessMode: string | null;
    currentInviteCode: string | null;
    nextAccessMode: string;
  }): Promise<string | null> {
    if (input.nextAccessMode === 'ALLOWED_USERS') {
      return input.currentAccessMode === 'ALLOWED_USERS' && isJoinCode(input.currentInviteCode)
        ? input.currentInviteCode
        : null;
    }

    if (input.nextAccessMode !== 'LINK_ONLY') {
      return input.currentInviteCode ?? null;
    }

    if (input.currentAccessMode === 'LINK_ONLY' && input.currentInviteCode) {
      return input.currentInviteCode;
    }

    return this.generateUniqueInviteCode();
  }

  async ensureInviteCodeForManagedRobot<
    T extends { id: string; accessMode: string; inviteCode?: string | null },
  >(robot: T): Promise<T> {
    if (robot.accessMode !== 'LINK_ONLY' || robot.inviteCode) {
      return robot;
    }

    const inviteCode = await this.generateUniqueInviteCode();
    await this.prisma.robot.update({
      where: { id: robot.id },
      data: { inviteCode },
    });

    return { ...robot, inviteCode };
  }
}
