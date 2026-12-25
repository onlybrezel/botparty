import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createRobotSchema, LIMITS, type UpdateRobotInput } from '@botparty/shared';
import { Prisma } from '@botparty/prisma';
import { createHash, randomBytes } from 'crypto';
import { hash } from 'argon2';
import { inputError, parseInput } from '../common/input-error';
import { isStaffRole } from '../common/robot-access';
import type { PrismaService } from '../prisma/prisma.service';
import type { RobotAccessService } from './robot-access.service';
import type { RobotDeviceService } from './robot-device.service';
import type { RobotInviteService } from './robot-invite.service';
import { slugTakenError, type RobotSlugService } from './robot-slug.service';
import {
  DEFAULT_ROBOT_CONTROLS,
  NEW_ROBOT_ACCESS,
  assertRobotTextAllowed,
  mergeRobotMetadataPatch,
  stripRobotWriteFields,
} from './robots.service.helpers';

export type RobotWriteTransaction = {
  $queryRaw: Prisma.TransactionClient['$queryRaw'];
  controlButton: Pick<Prisma.TransactionClient['controlButton'], 'createMany'>;
  robot: Pick<
    Prisma.TransactionClient['robot'],
    'count' | 'create' | 'delete' | 'findMany' | 'findUnique' | 'update'
  >;
  storageDeletionTask: Pick<Prisma.TransactionClient['storageDeletionTask'], 'createMany'>;
};

export type RobotWriteDatabase = {
  $transaction<T>(
    callback: (transaction: RobotWriteTransaction) => Promise<T>,
    options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
  ): Promise<T>;
  robot: Pick<PrismaService['robot'], 'update'>;
  user: Pick<PrismaService['user'], 'findUnique'>;
};

export class RobotWriteHelper {
  constructor(
    private readonly prisma: RobotWriteDatabase,
    private readonly access: Pick<RobotAccessService, 'invalidateCache'>,
    private readonly deviceService: Pick<RobotDeviceService, 'clearBoundDeviceMetadata' | 'withClaimTokenIssuedAt'>,
    private readonly slugService: Pick<RobotSlugService, 'buildSlugUpdate' | 'generateSlug' | 'validateAndNormalizeSlugInput'>,
    private readonly inviteService: Pick<RobotInviteService, 'generateUniqueInviteCode' | 'resolveInviteCode'>,
  ) {}

  async create(ownerId: string, input: unknown, maxRobotsPerOwner: number) {
    const data = parseInput(createRobotSchema, input);
    assertRobotTextAllowed(data);
    if (data.accessMode === 'PASSWORD' && !data.accessPassword) throw passwordMissingError();
    const metadata = this.deviceService.withClaimTokenIssuedAt(
      mergeRobotMetadataPatch({ access: NEW_ROBOT_ACCESS }, data.acl, data.stream),
    );
    const baseData = stripRobotWriteFields(data);

    let slug = this.slugService.generateSlug(data.name);
    if (data.slug) {
      slug = this.slugService.validateAndNormalizeSlugInput(data.slug);
    }

    const claimToken = randomBytes(32).toString('hex');
    const passwordHash =
      data.accessMode === 'PASSWORD' && data.accessPassword
        ? await hash(data.accessPassword, { type: 2 })
        : null;
    const inviteCode = await this.inviteService.resolveInviteCode({
      currentAccessMode: null,
      currentInviteCode: null,
      nextAccessMode: data.accessMode ?? 'OPEN',
    });

    let robot;
    try {
      robot = await this.prisma.$transaction(async (tx) => {
        // Serializes the per-owner entitlement check across all API instances.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "users" WHERE id = ${ownerId}::uuid FOR UPDATE`);
        if (maxRobotsPerOwner > 0) {
          const existingRobots = await tx.robot.count({ where: { ownerId } });
          if (existingRobots >= maxRobotsPerOwner) {
            throw new BadRequestException(
              `You can have at most ${maxRobotsPerOwner} robots.`,
            );
          }
        }

        if (data.slug) {
          const conflict = await tx.robot.findUnique({ where: { slug }, select: { id: true } });
          if (conflict) throw slugTakenError();
          const aliasHolders = await tx.robot.findMany({
            where: { slugAliases: { has: slug } },
            select: { id: true, slugAliases: true },
          });
          for (const holder of aliasHolders) {
            await tx.robot.update({
              where: { id: holder.id },
              data: { slugAliases: { set: holder.slugAliases.filter((entry) => entry !== slug) } },
            });
          }
        }

        const created = await tx.robot.create({
          data: {
            ...baseData,
            name: data.name,
            visibility: 'PRIVATE',
            accessPassword: passwordHash,
            inviteCode,
            metadata: metadata as Prisma.InputJsonValue,
            slug,
            claimTokenHash: createHash('sha256').update(claimToken).digest('hex'),
            ownerId,
          },
          include: {
            owner: {
              select: { id: true, username: true, displayName: true, avatarUrl: true },
            },
          },
        });

        await tx.controlButton.createMany({
          data: DEFAULT_ROBOT_CONTROLS.map((button) => ({
            ...button,
            robotId: created.id,
            cooldownMs: LIMITS.DEFAULT_CONTROL_COOLDOWN_MS,
            access: 'QUEUE_TURN',
            isEnabled: true,
          })),
        });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      throw isUniqueViolation(error) ? slugTakenError() : error;
    }

    return { robot, claimToken };
  }

  async applyRobotUpdate(
    robot: {
      id: string;
      slug: string;
      metadata: unknown;
      accessMode: string;
      accessPassword: string | null;
      inviteCode: string | null;
      slugAliases?: string[];
    },
    data: UpdateRobotInput,
  ) {
    assertRobotTextAllowed(data);
    const metadata = mergeRobotMetadataPatch(robot.metadata, data.acl, data.stream);
    const baseData = stripRobotWriteFields(data);

    const nextAccessMode = data.accessMode ?? robot.accessMode;
    if (data.accessMode === 'PASSWORD' && !data.accessPassword && !robot.accessPassword) {
      throw passwordMissingError();
    }

    const slugUpdate = await this.slugService.buildSlugUpdate(
      robot.id,
      robot.slug,
      robot.slugAliases,
      data.slug,
    );

    const nextAccessPassword =
      nextAccessMode === 'PASSWORD'
        ? data.accessPassword
          ? await hash(data.accessPassword, { type: 2 })
          : robot.accessPassword
        : null;
    const nextInviteCode = await this.inviteService.resolveInviteCode({
      currentAccessMode: robot.accessMode,
      currentInviteCode: robot.inviteCode,
      nextAccessMode,
    });

    try {
      const updated = await this.prisma.robot.update({
        where: { id: robot.id },
        data: {
          ...baseData,
          accessPassword: nextAccessPassword,
          inviteCode: nextInviteCode,
          ...(data.acl || data.stream ? { metadata: metadata as Prisma.InputJsonValue } : {}),
          ...slugUpdate,
        },
        include: {
          owner: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      });
      this.access.invalidateCache(robot.id);
      return updated;
    } catch (error) {
      throw isUniqueViolation(error) ? slugTakenError() : error;
    }
  }

  async regenerateClaimToken(robot: { id: string; metadata: unknown }) {
    const claimToken = randomBytes(32).toString('hex');
    const rotated = await this.prisma.robot.update({
      where: { id: robot.id },
      data: {
        claimTokenHash: createHash('sha256').update(claimToken).digest('hex'),
        deviceTokenVersion: { increment: 1 },
        metadata: this.deviceService.withClaimTokenIssuedAt(
          this.deviceService.clearBoundDeviceMetadata(robot.metadata),
        ) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    return { ...rotated, claimToken };
  }

  async regenerateInviteCode(robot: { id: string; accessMode: string }) {
    const inviteCode = await this.inviteService.generateUniqueInviteCode(robot.accessMode);
    return this.prisma.robot.update({
      where: { id: robot.id },
      data: { inviteCode },
      select: { id: true, inviteCode: true },
    });
  }

  async assertPrivateAccessForRequester(
    robot: { ownerId: string },
    requesterId: string,
  ): Promise<void> {
    const requester = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { role: true },
    });
    if (robot.ownerId !== requesterId && !isStaffRole(requester?.role)) {
      throw new NotFoundException('Robot not found');
    }
  }
}

function passwordMissingError() {
  return inputError('accessPassword', 'Enter a password for the room.');
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
