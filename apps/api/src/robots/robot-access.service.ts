import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  OnModuleDestroy,
  Logger,
  Inject,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { hash, verify } from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
type RobotAccessDatabase = {
  robot: Pick<PrismaService['robot'], 'findUnique' | 'update'>;
  robotAllowedUser: Pick<PrismaService['robotAllowedUser'], 'createMany' | 'deleteMany' | 'findMany' | 'upsert'>;
  user: Pick<PrismaService['user'], 'findUnique'>;
};
import { RedisService } from '../redis/redis.service';
import { isRecord } from '../common/json-value';
import { isStaffRole } from '../common/robot-access';
import type {
  RobotAccessPolicy,
  RobotStreamPolicy,
  RobotStreamCameraDescriptor,
  RoomAccessGrant,
  AllowedUserSummary,
  GuestAccess,
} from './robots.types';
import { normalizeRobotMetadata } from './robot-metadata.schema';
import { isJoinCode } from './robot-invite.service';

type PolicyCacheEntry = {
  access: RobotAccessPolicy;
  stream: RobotStreamPolicy;
  expiresAt: number;
};

const DEFAULT_ACCESS_POLICY: RobotAccessPolicy = {
  video: 'AUTHENTICATED',
  control: 'AUTHENTICATED',
  chat: 'AUTHENTICATED',
  chatPauseSec: 0,
};

const DEFAULT_STREAM_POLICY: RobotStreamPolicy = {
  targetBitrateKbps: null,
};

@Injectable()
export class RobotAccessService implements OnModuleDestroy {
  private readonly logger = new Logger(RobotAccessService.name);
  private readonly policyCache = new Map<string, PolicyCacheEntry>();
  private readonly _policyCacheSweeper: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PrismaService) private readonly prisma: RobotAccessDatabase,
    @Inject(RedisService) private readonly redis: Pick<RedisService, 'get' | 'set'>,
  ) {
    this._policyCacheSweeper = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.policyCache.entries()) {
        if (entry.expiresAt <= now) this.policyCache.delete(key);
      }
    }, 30_000);
  }

  onModuleDestroy() {
    clearInterval(this._policyCacheSweeper);
  }

  async getAccessPolicy(robotId: string): Promise<RobotAccessPolicy> {
    const entry = this._getCacheEntry(robotId);
    if (entry) return entry.access;
    await this._loadPolicyFromDb(robotId);
    return this.policyCache.get(robotId)?.access ?? DEFAULT_ACCESS_POLICY;
  }

  async getStreamPolicy(robotId: string): Promise<RobotStreamPolicy> {
    const entry = this._getCacheEntry(robotId);
    if (entry) return entry.stream;
    await this._loadPolicyFromDb(robotId);
    return this.policyCache.get(robotId)?.stream ?? DEFAULT_STREAM_POLICY;
  }

  async getAllowedUsers(robotId: string, ownerId: string): Promise<AllowedUserSummary[]> {
    const robot = await this.prisma.robot.findUnique({ where: { id: robotId }, select: { ownerId: true } });
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.ownerId !== ownerId) throw new NotFoundException('Robot not found');

    const entries = await this.prisma.robotAllowedUser.findMany({
      where: { robotId },
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
    });

    return entries.map((entry) => ({
      id: entry.user.id,
      username: entry.user.username,
      displayName: entry.user.displayName,
      avatarUrl: entry.user.avatarUrl,
      addedAt: entry.createdAt.toISOString(),
    }));
  }

  async addAllowedUser(robotId: string, ownerId: string, username: string): Promise<AllowedUserSummary> {
    const robot = await this.prisma.robot.findUnique({ where: { id: robotId }, select: { ownerId: true } });
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.ownerId !== ownerId) throw new NotFoundException('Robot not found');

    const normalizedUsername = username.trim();
    if (!normalizedUsername) throw new NotFoundException('Username is required');

    const user = await this.prisma.user.findUnique({
      where: { username: normalizedUsername },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const entry = await this.prisma.robotAllowedUser.upsert({
      where: { robotId_userId: { robotId, userId: user.id } },
      update: {},
      create: { robotId, userId: user.id },
      include: {
        user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
    });

    return {
      id: entry.user.id,
      username: entry.user.username,
      displayName: entry.user.displayName,
      avatarUrl: entry.user.avatarUrl,
      addedAt: entry.createdAt.toISOString(),
    };
  }

  async allowUsers(robotId: string, userIds: string[]) {
    await this.prisma.robotAllowedUser.createMany({
      data: userIds.map((userId) => ({ robotId, userId })),
      skipDuplicates: true,
    });
  }

  /** The owner removes a person, or a person leaves. */
  async removeAllowedUser(robotId: string, requesterId: string, userId: string) {
    const robot = await this.prisma.robot.findUnique({ where: { id: robotId }, select: { ownerId: true } });
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.ownerId !== requesterId && userId !== requesterId) throw new NotFoundException('Robot not found');

    await this.prisma.robotAllowedUser.deleteMany({ where: { robotId, userId } });
    return { ok: true };
  }

  async issueRoomAccessGrant(input: {
    robotId: string;
    requesterUserId: string | null;
    guestSessionId?: string;
    password?: string;
    inviteCode?: string;
  }): Promise<RoomAccessGrant> {
    const robot = await this._getRoomAccessContext(input.robotId, input.requesterUserId);

    if (!robot) throw new NotFoundException('Robot not found');

    const actorId = input.requesterUserId ?? `guest:${randomBytes(16).toString('hex')}`;
    const isOwner = input.requesterUserId === robot.ownerId;
    const isStaff = isStaffRole(robot.requesterRole);
    const isAllowedUser =
      Boolean(input.requesterUserId) &&
      (isOwner || isStaff || robot.allowedUsers.some((entry) => entry.userId === input.requesterUserId));

    if ((robot.visibility === 'PRIVATE' || robot.takenOffline) && !isOwner && !isStaff) {
      throw new NotFoundException('Robot not found');
    }

    if (robot.accessMode === 'ALLOWED_USERS' && !isAllowedUser) {
      const invited = isJoinCode(robot.inviteCode) && input.inviteCode?.trim() === robot.inviteCode;
      if (invited && input.requesterUserId) await this.allowUsers(robot.id, [input.requesterUserId]);
      else throw new ForbiddenException('You are not on the allow list for this robot');
    }

    if (robot.accessMode === 'PASSWORD' && !isOwner && !isStaff) {
      const password = input.password?.trim() ?? '';
      if (!password) throw new ForbiddenException('Password required');

      const verified = robot.accessPassword
        ? await this._verifyStoredPassword(robot.id, password, robot.accessPassword)
        : null;

      if (!verified) throw new ForbiddenException('Wrong password');
      robot.accessPassword = verified;
    }

    if (robot.accessMode === 'LINK_ONLY' && !isOwner && !isStaff) {
      const inviteCode = input.inviteCode?.trim() ?? '';
      if (!inviteCode) throw new ForbiddenException('Invite link required');
      if (!robot.inviteCode || inviteCode !== robot.inviteCode) {
        throw new ForbiddenException('Invalid invite link');
      }
    }

    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await this.redis.set(
      this._roomAccessKey(token),
      JSON.stringify({ robotId: robot.id, actorId, key: this._accessKeyHash(robot) }),
      'EX',
      60 * 60,
    );

    return { token, expiresAt: expiresAt.toISOString() };
  }

  async validateRoomAccess(input: {
    robotId: string;
    actorId: string;
    roomAccessToken?: string | undefined;
  }): Promise<boolean> {
    const requesterUserId = input.actorId.startsWith('guest:') ? null : input.actorId;
    const robot = await this._getRoomAccessContext(input.robotId, requesterUserId);

    if (!robot) return false;

    const isOwner = requesterUserId === robot.ownerId;
    const isStaff = isStaffRole(robot.requesterRole);
    const isAllowedUser =
      Boolean(requesterUserId) &&
      (isOwner || isStaff || robot.allowedUsers.some((entry) => entry.userId === requesterUserId));

    if (isOwner || isStaff) return true;
    if (robot.visibility === 'PRIVATE' || robot.takenOffline) return false;
    if (robot.accessMode === 'ALLOWED_USERS') return isAllowedUser;
    if (robot.accessMode !== 'PASSWORD' && robot.accessMode !== 'LINK_ONLY') return true;

    const grant = await this._readGrant(input.robotId, input.roomAccessToken);
    // A new password or invite link ends the access given out with the old one.
    if (!grant || grant.key !== this._accessKeyHash(robot)) return false;

    // Whoever got in as a guest stays in after signing in.
    return grant.actorId === input.actorId || grant.actorId.startsWith('guest:');
  }

  async resolveRoomAccessActorId(robotId: string, roomAccessToken?: string): Promise<string | null> {
    return (await this._readGrant(robotId, roomAccessToken))?.actorId ?? null;
  }

  private async _readGrant(
    robotId: string,
    roomAccessToken?: string,
  ): Promise<{ actorId: string; key: unknown } | null> {
    if (!roomAccessToken) {
      return null;
    }

    const raw = await this.redis.get(this._roomAccessKey(roomAccessToken));
    if (!raw) {
      return null;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        parsed['robotId'] !== robotId || typeof parsed['actorId'] !== 'string' || !parsed['actorId'].trim()
      ) {
        return null;
      }
      return { actorId: parsed['actorId'], key: parsed['key'] };
    } catch {
      return null;
    }
  }

  resolveGuestActorId(guestSessionId?: string): string | null {
    const raw = guestSessionId?.trim().toLowerCase() ?? '';
    if (/^[a-z0-9_-]{6,64}$/.test(raw)) return `guest:${raw}`;
    return null;
  }

  parseStreamFromMetadata(metadata: unknown): RobotStreamPolicy {
    return this._parseStreamFromMetadata(metadata);
  }

  private _getCacheEntry(robotId: string): PolicyCacheEntry | undefined {
    const cached = this.policyCache.get(robotId);
    return cached && cached.expiresAt > Date.now() ? cached : undefined;
  }

  private async _loadPolicyFromDb(robotId: string) {
    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: { metadata: true },
    });

    const access = this._parseAccessFromMetadata(robot?.metadata);
    const stream = this._parseStreamFromMetadata(robot?.metadata);
    this.policyCache.set(robotId, { access, stream, expiresAt: Date.now() + 5000 });
  }

  private async _getRoomAccessContext(robotId: string, requesterUserId: string | null) {
    if (!requesterUserId) {
      const robot = await this.prisma.robot.findUnique({
        where: { id: robotId },
        select: {
          id: true,
          ownerId: true,
          visibility: true,
          takenOffline: true,
          accessMode: true,
          accessPassword: true,
          inviteCode: true,
        },
      });

      if (!robot) return null;
      return {
        ...robot,
        allowedUsers: [],
        requesterRole: null as 'ADMIN' | 'MOD' | 'USER' | null,
      };
    }

    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: {
        id: true,
        ownerId: true,
        visibility: true,
        takenOffline: true,
        accessMode: true,
        accessPassword: true,
        inviteCode: true,
        allowedUsers: {
          where: { userId: requesterUserId },
          select: { userId: true },
        },
      },
    });

    if (!robot) return null;

    const requester = await this.prisma.user.findUnique({
      where: { id: requesterUserId },
      select: { role: true },
    });

    return { ...robot, requesterRole: requester?.role ?? null };
  }

  private _parseAccessFromMetadata(metadata: unknown): RobotAccessPolicy {
    const access = normalizeRobotMetadata(metadata).access;
    if (!access) return DEFAULT_ACCESS_POLICY;
    return {
      video: this._readAccessValue(access.video),
      control: this._readAccessValue(access.control),
      chat: this._readAccessValue(access.chat),
      chatPauseSec: access.chatPauseSec ?? 0,
    };
  }

  private _parseStreamFromMetadata(metadata: unknown): RobotStreamPolicy {
    const stream = normalizeRobotMetadata(metadata).stream;
    if (!stream) return DEFAULT_STREAM_POLICY;
    const bitrate = stream.targetBitrateKbps;
    const activeCameraId = typeof stream.activeCameraId === 'string' ? stream.activeCameraId.trim() : '';
    const cameras: RobotStreamCameraDescriptor[] | undefined = Array.isArray(stream.cameras)
      ? stream.cameras.reduce<RobotStreamCameraDescriptor[]>((acc, entry) => {
          const id = typeof entry.id === 'string' ? entry.id.trim() : '';
          if (!id) return acc;
          acc.push({
            id,
            label: typeof entry.label === 'string' ? entry.label.trim() || undefined : undefined,
            role: typeof entry.role === 'string' ? entry.role.trim() || undefined : undefined,
            enabled: typeof entry.enabled === 'boolean' ? entry.enabled : undefined,
            publishMode: typeof entry.publishMode === 'string' ? entry.publishMode.trim() || undefined : undefined,
          });
          return acc;
        }, [])
      : undefined;

    return {
      targetBitrateKbps:
        typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate >= 150 && bitrate <= 3000
          ? Math.round(bitrate)
          : DEFAULT_STREAM_POLICY.targetBitrateKbps,
      activeCameraId: activeCameraId || undefined,
      sendCameras: stream.sendCameras,
      pictures: stream.pictures,
      efficiencyMode: stream.efficiencyMode,
      cameras: cameras?.length ? cameras : undefined,
    };
  }

  private _readAccessValue(value: unknown): GuestAccess {
    if (value === 'ALL' || value === 'AUTHENTICATED' || value === 'DISABLED') return value;
    return 'AUTHENTICATED';
  }

  /** Returns the stored hash when the password is right. */
  private async _verifyStoredPassword(
    robotId: string,
    password: string,
    stored: string,
  ): Promise<string | null> {
    try {
      return (await verify(stored, password)) ? stored : null;
    } catch {
      if (stored !== password) return null;
      const accessPassword = await hash(password, { type: 2 });
      await this.prisma.robot.update({ where: { id: robotId }, data: { accessPassword } });
      this.logger.warn(`Migrated legacy plaintext room password for robot ${robotId}`);
      return accessPassword;
    }
  }

  private _accessKeyHash(robot: {
    accessMode: string;
    accessPassword: string | null;
    inviteCode: string | null;
  }): string {
    const secret = robot.accessMode === 'PASSWORD' ? robot.accessPassword : robot.inviteCode;
    return createHash('sha256').update(`${robot.accessMode}:${secret ?? ''}`).digest('hex');
  }

  private _roomAccessKey(token: string): string {
    return `robot:room-access:${token}`;
  }

  invalidateCache(robotId: string) {
    this.policyCache.delete(robotId);
  }
}
