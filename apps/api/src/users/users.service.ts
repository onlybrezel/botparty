import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hash, verify } from 'argon2';
import { Prisma } from '@botparty/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';
import { UpdateMeInput, UpdateAdminUserInput } from './users.schema';
import type { JwtPayload } from '@botparty/shared';
import { PlatformUserService } from '../wallet/platform-user.service';
import { LiveRobots } from '../gateway/live-robots';
import { inputError } from '../common/input-error';
import { StorageDeletionService } from '../storage/storage-deletion.service';
import { StaffLogService, personLabel } from '../moderation/staff-log.service';

type UsersTransaction = {
  $queryRaw: Prisma.TransactionClient['$queryRaw'];
  user: Pick<Prisma.TransactionClient['user'], 'count' | 'findUnique' | 'findUniqueOrThrow' | 'update'>;
  robot: Pick<Prisma.TransactionClient['robot'], 'deleteMany' | 'findMany'>;
  recording: Pick<Prisma.TransactionClient['recording'], 'findMany'>;
  storageDeletionTask: Pick<Prisma.TransactionClient['storageDeletionTask'], 'createMany'>;
};

type UsersDatabase = {
  $transaction<T>(callback: (tx: UsersTransaction) => Promise<T>): Promise<T>;
  adminAuditLog: Pick<PrismaService['adminAuditLog'], 'findMany'>;
  analyticsEvent: Pick<PrismaService['analyticsEvent'], 'findMany'>;
  billingIntent: Pick<PrismaService['billingIntent'], 'findMany'>;
  chatMessage: Pick<PrismaService['chatMessage'], 'findMany'>;
  payoutRequest: Pick<PrismaService['payoutRequest'], 'findMany'>;
  queueEntry: Pick<PrismaService['queueEntry'], 'findMany'>;
  recording: Pick<PrismaService['recording'], 'findMany'>;
  report: Pick<PrismaService['report'], 'findMany'>;
  robot: Pick<PrismaService['robot'], 'findMany'>;
  robotModerationEntry: Pick<PrismaService['robotModerationEntry'], 'findMany'>;
  session: Pick<PrismaService['session'], 'findMany'>;
  transaction: Pick<PrismaService['transaction'], 'findMany'>;
  user: Pick<PrismaService['user'], 'findMany' | 'findUnique' | 'update'>;
};

type StaffWallet = {
  adminAdjustInTransaction(
    tx: UsersTransaction,
    input: { userId: string; delta: number; reason: string; requesterId: string },
  ): Promise<unknown>;
};

type StaffEditableUser = {
  username: string;
  displayName: string | null;
  email: string;
  role: string;
  isActive: boolean;
  credits: number;
  balance: number;
};

/** For the staff log, so without the email address itself. */
function describeChanges(before: StaffEditableUser, after: StaffEditableUser, newPassword: boolean): string {
  return [
    before.role !== after.role && `Role: ${after.role}`,
    before.isActive !== after.isActive && (after.isActive ? 'Switched on' : 'Switched off'),
    before.username !== after.username && `Username: ${after.username}`,
    before.displayName !== after.displayName && 'Name changed',
    before.email !== after.email && 'Email changed',
    newPassword && 'New password',
    (before.credits !== after.credits || before.balance !== after.balance) && 'Credits changed',
  ].filter(Boolean).join(', ');
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: UsersDatabase,
    @Inject(WalletService) private readonly walletService: StaffWallet,
    @Inject(PlatformUserService)
    private readonly platformUser: Pick<PlatformUserService, 'getPlatformUserId' | 'isPlatformUser'>,
    @Inject(StorageDeletionService)
    private readonly storageDeletion: Pick<StorageDeletionService, 'enqueue' | 'recordingBucket' | 'thumbnailBucket'>,
    @Inject(LiveRobots)
    private readonly connections: Pick<LiveRobots, 'accountChanged' | 'disconnectRobot'>,
    @Inject(StaffLogService) private readonly staffLog: Pick<StaffLogService, 'record'>,
  ) {}

  async findById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        role: true,
        balance: true,
        credits: true,
        createdAt: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async exportOwnData(userId: string, password: string) {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        avatarUrl: true,
        role: true,
        balance: true,
        credits: true,
        createdAt: true,
        legalAcceptedAt: true,
        acceptedTermsVersion: true,
        acceptedPrivacyVersion: true,
        emailVerified: true,
        passwordHash: true,
      },
    });

    if (!account) {
      throw new NotFoundException('User not found');
    }
    if (!(await verify(account.passwordHash, password))) {
      throw inputError('password', 'Password is wrong.');
    }

    const [robots, sessions, queueEntries, chatMessages, transactions, billingIntents, payouts, moderation, analytics, auditHistory, recordings, reports] = await Promise.all([
      this.prisma.robot.findMany({
        where: { ownerId: userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, slug: true, description: true, thumbnailUrl: true, visibility: true, accessMode: true, queueMode: true, status: true, tags: true, createdAt: true, updatedAt: true },
      }),
      this.prisma.session.findMany({
        where: { userId },
        orderBy: { startedAt: 'desc' },
        select: { id: true, robotId: true, startedAt: true, endedAt: true, durationMs: true, status: true, peakViewers: true, totalCommands: true, createdAt: true },
      }),
      this.prisma.queueEntry.findMany({
        where: { userId },
        orderBy: { joinedAt: 'desc' },
        select: { id: true, robotId: true, position: true, votes: true, joinedAt: true, expiresAt: true },
      }),
      this.prisma.chatMessage.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, robotId: true, content: true, isSystem: true, deletedAt: true, createdAt: true },
      }),
      this.prisma.transaction.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, type: true, amount: true, balanceAfter: true, ledgerGroupId: true, billingIntentId: true, payoutRequestId: true, description: true, createdAt: true },
      }),
      this.prisma.billingIntent.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, provider: true, providerRef: true, packageId: true, amountCents: true, currency: true, creditsAmount: true, reversedCredits: true, status: true, paidAt: true, refundedAt: true, termsVersion: true, immediateDeliveryConsentAt: true, createdAt: true, updatedAt: true },
      }),
      this.prisma.payoutRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, amount: true, status: true, destinationType: true, destinationLast4: true, notes: true, reviewedAt: true, providerRef: true, paidAt: true, createdAt: true, updatedAt: true },
      }),
      this.prisma.robotModerationEntry.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, robotId: true, action: true, reason: true, expiresAt: true, isActive: true, createdAt: true, updatedAt: true },
      }),
      this.prisma.analyticsEvent.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, robotId: true, event: true, createdAt: true },
      }),
      this.prisma.adminAuditLog.findMany({
        where: { OR: [{ actorId: userId }, { targetType: 'user', targetId: userId }] },
        orderBy: { createdAt: 'desc' },
        select: { id: true, action: true, targetType: true, targetId: true, createdAt: true },
      }),
      this.prisma.recording.findMany({
        where: { session: { userId } },
        orderBy: { startedAt: 'desc' },
        select: { id: true, sessionId: true, robotId: true, cameraId: true, startedAt: true, endedAt: true, createdAt: true },
      }),
      this.prisma.report.findMany({
        where: { reporterId: userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, robotId: true, userId: true, reason: true, details: true, status: true, createdAt: true },
      }),
    ]);

    const { passwordHash: _passwordHash, ...profile } = account;
    void _passwordHash;

    return {
      exportedAt: new Date().toISOString(),
      profile,
      robots,
      sessions,
      queueEntries,
      chatMessages,
      transactions,
      billingIntents,
      payouts: payouts.map((payout) => ({
        ...payout,
        destination: `${payout.destinationType === 'IBAN' ? 'IBAN' : 'PayPal'} ••••${payout.destinationLast4}`,
      })),
      moderation,
      analytics,
      auditHistory,
      recordings,
      reports,
    };
  }

  async findByUsername(username: string) {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
      },
    });
    if (!user || this.platformUser.isPlatformUser(user.id)) throw new NotFoundException('User not found');
    return user;
  }

  async updateMe(userId: string, dto: UpdateMeInput) {
    const updates: { displayName?: string | null } = {};

    if (dto.displayName !== undefined) {
      const cleaned = dto.displayName.trim();
      updates.displayName = cleaned.length > 0 ? cleaned : null;
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: updates,
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        role: true,
        balance: true,
        credits: true,
        createdAt: true,
      },
    });
  }

  async listUsersForStaff(input?: { q?: string; limit?: number; requesterRole?: string }) {
    const limit = Math.max(1, Math.min(input?.limit ?? 100, 250));
    const query = input?.q?.trim();
    const platformId = this.platformUser.getPlatformUserId();

    return this.prisma.user.findMany({
      where: {
        id: { not: platformId },
        ...(query
          ? {
              OR: [
                { username: { contains: query, mode: 'insensitive' } },
                ...(input?.requesterRole === 'ADMIN' ? [{ email: { contains: query, mode: 'insensitive' } as const }] : []),
                { displayName: { contains: query, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      take: limit,
      orderBy: [{ createdAt: 'desc' }],
      select: input?.requesterRole === 'ADMIN' ? {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        email: true,
        role: true,
        isActive: true,
        credits: true,
        balance: true,
        lastLoginAt: true,
        createdAt: true,
      } : {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  async updateUserByStaff(
    id: string,
    requester: JwtPayload,
    input: UpdateAdminUserInput,
  ) {
    const { result, target, changes } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM "users"
        WHERE id IN (${id}::uuid, ${requester.sub}::uuid)
        ORDER BY id
        FOR UPDATE
      `);
      const [actor, target] = await Promise.all([
        tx.user.findUnique({
          where: { id: requester.sub },
          select: { id: true, role: true, isActive: true },
        }),
        tx.user.findUnique({
          where: { id },
          select: {
            id: true,
            username: true,
            displayName: true,
            email: true,
            role: true,
            isActive: true,
            deletedAt: true,
            credits: true,
            balance: true,
          },
        }),
      ]);

      if (!actor?.isActive || actor.role !== 'ADMIN') {
        throw new ForbiddenException('Admin role required');
      }

      if (!target) {
        throw new NotFoundException('User not found');
      }

      if (target.deletedAt) {
        throw new ConflictException('Deleted accounts cannot be modified');
      }

      if (this.platformUser.isPlatformUser(target.id)) {
        throw new ForbiddenException('Cannot modify the platform user');
      }

      if (target.id === actor.id) {
        if (input.role !== undefined && input.role !== 'ADMIN') {
          throw inputError('role', 'You cannot take away your own admin role. Another admin can do that.');
        }
        if (input.isActive === false) {
          throw inputError('isActive', 'You cannot switch off your own account.');
        }
      }

      const updates: {
        username?: string;
        email?: string;
        displayName?: string | null;
        passwordHash?: string;
        role?: 'ADMIN' | 'MOD' | 'USER';
        isActive?: boolean;
        credits?: number;
        tokenVersion?: { increment: number };
      } = {};

      if (input.username !== undefined) {
        const username = this.parseUsername(input.username.trim());
        if (username !== target.username) {
          const existing = await tx.user.findUnique({
            where: { username },
            select: { id: true },
          });
          if (existing) {
            throw new ConflictException('Username already taken');
          }
        }
        updates.username = username;
      }

      if (input.email !== undefined) {
        const email = this.parseEmail(input.email.trim().toLowerCase());
        if (email !== target.email) {
          const existing = await tx.user.findUnique({
            where: { email },
            select: { id: true },
          });
          if (existing) {
            throw new ConflictException('Email already registered');
          }
        }
        updates.email = email;
      }

      if (input.displayName !== undefined) {
        const next = typeof input.displayName === 'string' ? input.displayName.trim() : '';
        updates.displayName = next.length > 0 ? next : null;
      }

      if (input.password !== undefined) {
        const password = this.parsePassword(input.password);
        updates.passwordHash = await hash(password, { type: 2 });
        updates.tokenVersion = { increment: 1 };
      }

      if (input.role === 'ADMIN' || input.role === 'MOD' || input.role === 'USER') {
        if (target.role === 'ADMIN' && input.role !== 'ADMIN') {
          await this.ensureAnotherActiveAdminExists(tx, target.id);
        }
        updates.role = input.role;
      }

      if (typeof input.isActive === 'boolean') {
        if (target.role === 'ADMIN' && input.isActive === false) {
          await this.ensureAnotherActiveAdminExists(tx, target.id);
        }
        updates.isActive = input.isActive;
      }

      if (typeof input.credits === 'number' && Number.isFinite(input.credits)) {
        updates.credits = Math.round(input.credits);
      }

      // Balance changes remain in this transaction so the profile mutation,
      // authority check, balance and audit ledger commit atomically.
      const balanceTarget =
        typeof input.balance === 'number' && Number.isFinite(input.balance)
          ? Math.round(input.balance)
          : null;

      if (Object.keys(updates).length === 0 && balanceTarget === null) {
        throw new BadRequestException('No valid user changes provided');
      }

      if (balanceTarget !== null && balanceTarget !== target.balance) {
        await this.walletService.adminAdjustInTransaction(tx, {
          userId: id,
          delta: balanceTarget - target.balance,
          reason: `staff balance set to ${balanceTarget}`,
          requesterId: requester.sub,
        });
      }

      const updated = Object.keys(updates).length > 0
        ? await tx.user.update({
            where: { id },
            data: updates,
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
              email: true,
              role: true,
              isActive: true,
              credits: true,
              balance: true,
              lastLoginAt: true,
              createdAt: true,
            },
          })
        : await tx.user.findUniqueOrThrow({
            where: { id },
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
              email: true,
              role: true,
              isActive: true,
              credits: true,
              balance: true,
              lastLoginAt: true,
              createdAt: true,
            },
          });

      return { result: updated, target, changes: describeChanges(target, updated, input.password !== undefined) };
    });
    await this.connections.accountChanged(id);
    if (changes) {
      await this.staffLog.record({
        actorId: requester.sub,
        action: 'update_user',
        targetType: 'user',
        targetId: id,
        target: personLabel(target),
        detail: changes,
      });
    }
    return result;
  }

  async deleteUserByStaff(id: string, requester: JwtPayload) {
    if (this.platformUser.isPlatformUser(id)) {
      throw new ForbiddenException('Cannot delete the platform user');
    }

    if (id === requester.sub) {
      throw new ForbiddenException('You cannot delete your own account from the staff dashboard');
    }

    const { robotIds, name } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM "users"
        WHERE id IN (${id}::uuid, ${requester.sub}::uuid)
        ORDER BY id
        FOR UPDATE
      `);
      const [actor, target] = await Promise.all([
        tx.user.findUnique({
          where: { id: requester.sub },
          select: { id: true, role: true, isActive: true },
        }),
        tx.user.findUnique({
          where: { id },
          select: { id: true, username: true, displayName: true, role: true, isActive: true },
        }),
      ]);
      if (!actor?.isActive || actor.role !== 'ADMIN') {
        throw new ForbiddenException('Admin role required');
      }
      if (!target) {
        throw new NotFoundException('User not found');
      }
      if (target.role === 'ADMIN') {
        await this.ensureAnotherActiveAdminExists(tx, target.id);
      }
      return { robotIds: await this.removeAccountData(tx, target.id), name: personLabel(target) };
    });
    await this.connections.accountChanged(id);
    await this.disconnectRobots(robotIds);
    await this.staffLog.record({
      actorId: requester.sub,
      action: 'delete_user',
      targetType: 'user',
      targetId: id,
      target: name,
    });
  }

  async deleteOwnAccount(userId: string, password: string) {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!account) throw new NotFoundException('User not found');
    if (!(await verify(account.passwordHash, password))) {
      throw inputError('password', 'Password is wrong.');
    }

    const robotIds = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "users" WHERE id = ${userId}::uuid FOR UPDATE`);
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, isActive: true },
      });
      if (!user || !user.isActive) {
        return [];
      }
      if (user.role === 'ADMIN') {
        await this.ensureAnotherActiveAdminExists(tx, userId);
      }
      return this.removeAccountData(tx, userId);
    });
    await this.connections.accountChanged(userId);
    await this.disconnectRobots(robotIds);
  }

  private async removeAccountData(tx: UsersTransaction, userId: string) {
    const robotIds = await this.enqueueOwnedObjectDeletions(tx, userId);
    await tx.robot.deleteMany({ where: { ownerId: userId } });
    await this.anonymizeUser(tx, userId);
    return robotIds;
  }

  private async disconnectRobots(robotIds: string[]) {
    await Promise.all(robotIds.map((id) => this.connections.disconnectRobot(id, 'This robot was deleted.')));
  }

  private anonymizeUser(tx: UsersTransaction, userId: string) {
    const suffix = userId.replace(/-/g, '').slice(0, 20);
    return tx.user.update({
      where: { id: userId },
      data: {
        username: `deleted_${suffix}`,
        email: `deleted+${userId}@botparty.invalid`,
        passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$disabled-disabled-disabled-disabled$disabled-disabled-disabled-disabled-disabled-disabled-disabled',
        displayName: null,
        avatarUrl: null,
        role: 'USER',
        isActive: false,
        emailVerified: false,
        tokenVersion: { increment: 1 },
        deletedAt: new Date(),
      },
    });
  }

  private async enqueueOwnedObjectDeletions(tx: UsersTransaction, ownerId: string) {
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM "robots" WHERE "ownerId" = ${ownerId}::uuid FOR UPDATE
    `);
    const [recordings, robots] = await Promise.all([
      tx.recording.findMany({
        where: { robot: { ownerId } },
        select: { objectKey: true },
      }),
      tx.robot.findMany({ where: { ownerId }, select: { id: true } }),
    ]);
    await this.storageDeletion.enqueue(
      tx,
      this.storageDeletion.recordingBucket,
      recordings.map((recording) => recording.objectKey),
    );
    await this.storageDeletion.enqueue(
      tx,
      this.storageDeletion.thumbnailBucket,
      [
        `avatars/${ownerId}/`,
        ...robots.map((robot) => `robot-thumbnails/${robot.id}/`),
      ],
    );
    return robots.map((robot) => robot.id);
  }

  private async ensureAnotherActiveAdminExists(tx: UsersTransaction, excludedUserId: string) {
    const otherAdminCount = await tx.user.count({
      where: {
        role: 'ADMIN',
        isActive: true,
        // The platform account is an admin nobody can sign in to.
        id: { notIn: [excludedUserId, this.platformUser.getPlatformUserId()] },
      },
    });

    if (otherAdminCount === 0) {
      throw new BadRequestException('This is the last admin. Make someone else an admin first.');
    }
  }

  private parseUsername(value: string) {
    if (value.length < 3 || value.length > 32 || !/^[a-zA-Z0-9_-]+$/.test(value)) {
      throw inputError('username', 'Use 3 to 32 letters, numbers, hyphens or underscores.');
    }
    return value;
  }

  private parseEmail(value: string) {
    if (value.length === 0 || value.length > 255) {
      throw inputError('email', 'Enter a valid email address.');
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(value)) {
      throw inputError('email', 'Enter a valid email address.');
    }

    return value;
  }

  private parsePassword(value: string) {
    if (value.length < 8 || value.length > 128) {
      throw inputError('password', 'Use 8 to 128 characters.');
    }
    return value;
  }
}
