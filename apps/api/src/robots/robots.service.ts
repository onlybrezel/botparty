import { Inject, Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { inputError, parseInput } from '../common/input-error';
import { RedisService } from '../redis/redis.service';
import {
  updateRobotSchema,
  type RobotGoLiveStep,
  type UpdateRobotInput,
} from '@botparty/shared';
import { Prisma } from '@botparty/prisma';
import { normalizeRobotMetadata } from './robot-metadata.schema';
import { RobotTelemetryService } from './robot-telemetry.service';
import { RobotThumbnailService } from './robot-thumbnail.service';
import { RobotAccessService } from './robot-access.service';
import { RobotWebhookService } from './robot-webhook.service';
import { RobotDeviceService } from './robot-device.service';
import { RobotSlugService } from './robot-slug.service';
import { isJoinCode, RobotInviteService } from './robot-invite.service';
import { ChatPersistenceService } from './chat-persistence.service';
import { RobotCameraService } from './robot-camera.service';
import { RobotActionQueueService } from './robot-action-queue.service';
import { readNonNegativeIntegerEnv } from '../common/config-number';
import { LiveRobots } from '../gateway/live-robots';
import { RobotRoomStateHelper, type RobotRoomStateDatabase } from './robot-room-state.helper';
import {
  RobotWriteHelper,
  type RobotWriteDatabase,
  type RobotWriteTransaction,
} from './robot-write.helper';
import { PlatformUserService } from '../wallet/platform-user.service';
import {
  PUBLIC_ROBOT_SELECT,
  goLiveChecks,
  liveFirst,
  toManagedRobot,
  toPublicRobot,
} from './robots.service.helpers';
import { staleRobotCutoff } from './robot-public-state';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageDeletionService } from '../storage/storage-deletion.service';
import { StaffLogService } from '../moderation/staff-log.service';
import type {
  AllowedUserSummary,
  ChatHistoryMessage,
  ChatHistoryPage,
  RobotAccessPolicy,
  RobotActionPayload,
  RobotStreamPolicy,
  RoomAccessGrant,
} from './robots.types';

const GO_LIVE_STEPS: Array<[RobotGoLiveStep, string]> = [
  ['connected', 'connection'],
  ['camera', 'camera'],
  ['command', 'a driving command'],
  ['emergencyStopTested', 'emergency stop test'],
];

/** Who may enter the room and see the video */
function accessRules(robot: {
  visibility: string;
  accessMode: string;
  accessPassword: string | null;
  inviteCode: string | null;
  metadata: unknown;
}) {
  const video = normalizeRobotMetadata(robot.metadata).access?.video;
  return JSON.stringify([robot.visibility, robot.accessMode, robot.accessPassword, robot.inviteCode, video]);
}

const LOGGED_SETTINGS = [
  ['name', 'name'],
  ['slug', 'web address'],
  ['description', 'description'],
  ['tags', 'tags'],
  ['visibility', 'visibility'],
  ['accessMode', 'who may enter'],
  ['accessPassword', 'room password'],
  ['queueMode', 'line'],
  ['maxTurnTime', 'turn length'],
  ['metadata', 'access and video'],
] as const;

type LoggedSettings = Record<(typeof LOGGED_SETTINGS)[number][0], unknown>;

function changedSettings(before: LoggedSettings, after: LoggedSettings): string[] {
  return LOGGED_SETTINGS.filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map(
    ([, label]) => label,
  );
}

type PublicRobot = ReturnType<typeof toPublicRobot>;

const PUBLIC_DISCOVERY_CACHE_TTL_MS = 5_000;
const PUBLIC_DISCOVERY_CACHE_MAX_ENTRIES = 64;

type RobotsDatabase = RobotWriteDatabase &
  RobotRoomStateDatabase & {
    $transaction<T>(
      callback: (transaction: RobotWriteTransaction) => Promise<T>,
      options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
    ): Promise<T>;
    robot: Pick<
      PrismaService['robot'],
      'count' | 'findMany' | 'findUnique' | 'update' | 'updateMany'
    >;
  };

@Injectable()
export class RobotsService {
  private readonly logger = new Logger(RobotsService.name);
  private readonly maxRobotsPerOwner: number;
  private readonly writeHelper: RobotWriteHelper;
  private readonly roomStateHelper: RobotRoomStateHelper;
  private readonly platformUserId: string;
  private readonly publicDiscoveryCache = new Map<
    string,
    { expiresAt: number; robots: PublicRobot[] }
  >();
  private readonly publicDiscoveryRefreshes = new Map<string, Promise<PublicRobot[]>>();

  constructor(
    @Inject(PrismaService) private readonly prisma: RobotsDatabase,
    @Inject(RedisService) private readonly redis: Pick<RedisService, 'del' | 'get' | 'set'>,
    @Inject(RobotTelemetryService)
    private readonly telemetry: Pick<
      RobotTelemetryService,
      'getLogs' | 'getTelemetry' | 'ingestLogsByRobotId' | 'ingestTelemetryByRobotId'
    >,
    @Inject(RobotThumbnailService)
    private readonly thumbnail: Pick<RobotThumbnailService, 'clear' | 'read' | 'save'>,
    @Inject(RobotAccessService)
    private readonly access: Pick<
      RobotAccessService,
      | 'addAllowedUser'
      | 'allowUsers'
      | 'getAccessPolicy'
      | 'getAllowedUsers'
      | 'getStreamPolicy'
      | 'invalidateCache'
      | 'issueRoomAccessGrant'
      | 'removeAllowedUser'
      | 'resolveGuestActorId'
      | 'resolveRoomAccessActorId'
      | 'validateRoomAccess'
    >,
    @Inject(RobotWebhookService)
    private readonly webhooks: Pick<RobotWebhookService, 'emitRobotStatus'>,
    @Inject(ChatPersistenceService)
    private readonly chatPersistence: Pick<ChatPersistenceService, 'enqueue'>,
    @Inject(ConfigService) private readonly configService: { get(key: string): unknown },
    @Inject(RobotDeviceService)
    private readonly deviceService: Pick<
      RobotDeviceService,
      | 'clearBoundDeviceMetadata'
      | 'findByClaimToken'
      | 'validateOrBindRobotDevice'
      | 'validateRobotAuth'
      | 'withClaimTokenIssuedAt'
    >,
    @Inject(RobotSlugService)
    private readonly slugService: Pick<
      RobotSlugService,
      'buildSlugUpdate' | 'findRobotBySlugAny' | 'generateSlug' | 'validateAndNormalizeSlugInput'
    >,
    @Inject(RobotInviteService)
    private readonly inviteService: Pick<
      RobotInviteService,
      'ensureInviteCodeForManagedRobot' | 'generateUniqueInviteCode' | 'resolveInviteCode'
    >,
    @Inject(RobotCameraService)
    private readonly cameraService: Pick<
      RobotCameraService,
      'removeExternalStreamCamera' | 'upsertExternalStreamCamera'
    >,
    @Inject(RobotActionQueueService)
    private readonly actionQueueService: Pick<
      RobotActionQueueService,
      'consumeActionsByRobotId' | 'enqueueAction' | 'enqueueActionForRobot'
    >,
    @Inject(LiveRobots)
    private readonly connections: Pick<LiveRobots, 'accessChanged' | 'disconnectRobot' | 'viewers'>,
    @Inject(PlatformUserService)
    private readonly platformUser: Pick<PlatformUserService, 'getPlatformUserId'>,
    @Inject(NotificationsService)
    private readonly notifications: Pick<NotificationsService, 'publishSafely'>,
    @Inject(StorageDeletionService)
    private readonly storageDeletion: Pick<
      StorageDeletionService,
      'enqueue' | 'recordingBucket' | 'thumbnailBucket'
    >,
    @Inject(StaffLogService) private readonly staffLog: Pick<StaffLogService, 'record'>,
  ) {
    this.maxRobotsPerOwner = readNonNegativeIntegerEnv(
      this.configService,
      'MAX_ROBOTS_PER_OWNER',
      25,
    );
    this.platformUserId = this.platformUser.getPlatformUserId();
    this.writeHelper = new RobotWriteHelper(
      this.prisma,
      this.access,
      this.deviceService,
      this.slugService,
      this.inviteService,
    );
    this.roomStateHelper = new RobotRoomStateHelper(
      this.prisma,
      this.redis,
      this.access,
      this.chatPersistence,
    );
  }

  /** New robots are always private. The claim token is returned only here. */
  async create(ownerId: string, input: unknown) {
    const { robot, claimToken } = await this.writeHelper.create(ownerId, input, this.maxRobotsPerOwner);
    this.forgetPublicDiscovery();
    this.logger.log(`Robot created: ${robot.name} (${robot.slug}) by ${ownerId}`);
    return { ...toManagedRobot(robot, null), claimToken };
  }

  async findAll(filters?: {
    visibility?: string;
    status?: string;
    tag?: string;
    q?: string;
    sort?: string;
    limit?: string;
    offset?: string;
  }) {
    const query = filters?.q?.trim();
    const sort = filters?.sort?.trim().toLowerCase();
    const normalizedStatus = filters?.status?.trim().toUpperCase();
    const statusFilter =
      normalizedStatus === 'ONLINE' ||
      normalizedStatus === 'OFFLINE' ||
      normalizedStatus === 'BUSY' ||
      normalizedStatus === 'MAINTENANCE'
        ? normalizedStatus
        : undefined;
    const take = Math.min(Math.max(Number(filters?.limit) || 50, 1), 200);
    const skip = Math.max(Number(filters?.offset) || 0, 0);

    const orderBy: Prisma.RobotOrderByWithRelationInput[] =
      sort === 'new'
        ? [{ createdAt: 'desc' }]
        : sort === 'sessions'
          ? [{ totalSessions: 'desc' }, { viewerCount: 'desc' }, { createdAt: 'desc' }]
          : sort === 'name'
            ? [{ name: 'asc' }, { createdAt: 'desc' }]
            : [{ viewerCount: 'desc' }, { createdAt: 'desc' }];

    const cacheKey = JSON.stringify({
      operation: 'findAll',
      query: query ?? null,
      sort: sort ?? null,
      status: statusFilter ?? null,
      tag: filters?.tag ?? null,
      take,
      skip,
    });

    const where: Prisma.RobotWhereInput = {
      visibility: 'PUBLIC',
      takenOffline: false,
      ownerId: { not: this.platformUserId },
      ...(statusFilter && { status: statusFilter }),
      ...(filters?.tag && { tags: { has: filters.tag } }),
      ...(query && {
        OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { description: { contains: query, mode: 'insensitive' } },
          { tags: { has: query } },
          {
            owner: {
              OR: [
                { username: { contains: query, mode: 'insensitive' } },
                { displayName: { contains: query, mode: 'insensitive' } },
              ],
            },
          },
        ],
      }),
    };

    return this.cachedPublicDiscovery(cacheKey, async () => {
      const cutoff = staleRobotCutoff();
      const live: Prisma.RobotWhereInput = {
        AND: [where, { status: { in: ['ONLINE', 'BUSY'] }, lastOnlineAt: { gte: cutoff } }],
      };
      const notLive: Prisma.RobotWhereInput = {
        AND: [
          where,
          {
            OR: [
              { status: { notIn: ['ONLINE', 'BUSY'] } },
              { lastOnlineAt: null },
              { lastOnlineAt: { lt: cutoff } },
            ],
          },
        ],
      };
      const liveCount = await this.prisma.robot.count({ where: live });
      const liveRobots =
        skip < liveCount
          ? await this.prisma.robot.findMany({
              where: live,
              orderBy,
              take,
              skip,
              select: PUBLIC_ROBOT_SELECT,
            })
          : [];
      const otherRobots =
        liveRobots.length < take
          ? await this.prisma.robot.findMany({
              where: notLive,
              orderBy,
              take: take - liveRobots.length,
              skip: Math.max(0, skip - liveCount),
              select: PUBLIC_ROBOT_SELECT,
            })
          : [];

      return [...liveRobots, ...otherRobots].map((robot) => toPublicRobot(robot));
    });
  }

  private async cachedPublicDiscovery(
    key: string,
    load: () => Promise<PublicRobot[]>,
  ): Promise<PublicRobot[]> {
    const now = Date.now();
    const cached = this.publicDiscoveryCache.get(key);
    if (cached && cached.expiresAt > now) return cached.robots;
    if (cached) this.publicDiscoveryCache.delete(key);

    const activeRefresh = this.publicDiscoveryRefreshes.get(key);
    if (activeRefresh) return activeRefresh;

    const refresh = load().then((robots) => {
      // A robot changed meanwhile, so this list may still show one that is private now.
      if (this.publicDiscoveryRefreshes.get(key) !== refresh) return robots;
      if (this.publicDiscoveryCache.size >= PUBLIC_DISCOVERY_CACHE_MAX_ENTRIES) {
        const oldestKey = this.publicDiscoveryCache.keys().next().value as string | undefined;
        if (oldestKey) this.publicDiscoveryCache.delete(oldestKey);
      }
      this.publicDiscoveryCache.set(key, {
        expiresAt: Date.now() + PUBLIC_DISCOVERY_CACHE_TTL_MS,
        robots,
      });
      return robots;
    });
    this.publicDiscoveryRefreshes.set(key, refresh);
    try {
      return await refresh;
    } finally {
      if (this.publicDiscoveryRefreshes.get(key) === refresh) this.publicDiscoveryRefreshes.delete(key);
    }
  }

  private forgetPublicDiscovery() {
    this.publicDiscoveryCache.clear();
    this.publicDiscoveryRefreshes.clear();
  }

  async findBySlug(slug: string) {
    const robot = await this.slugService.findRobotBySlugAny(slug);
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.visibility === 'PRIVATE' || robot.takenOffline) {
      throw new NotFoundException('Robot not found');
    }
    return toPublicRobot(robot);
  }

  async findByUsernameAndSlug(username: string, slug: string) {
    const robot = await this.slugService.findRobotBySlugAny(slug);
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.visibility === 'PRIVATE' || robot.takenOffline) {
      throw new NotFoundException('Robot not found');
    }
    if (robot.owner.username.toLowerCase() !== username.trim().toLowerCase()) {
      throw new NotFoundException('Robot not found');
    }
    return toPublicRobot(robot);
  }

  async findById(id: string) {
    const robot = await this.prisma.robot.findUnique({
      where: { id },
      include: {
        owner: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
      },
    });
    if (!robot) throw new NotFoundException('Robot not found');
    return robot;
  }

  async findByOwner(ownerId: string) {
    const robots = await this.prisma.robot.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: {
        owner: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
      },
    });
    const managed = await Promise.all(
      robots.map(async (robot) =>
        this.managedRobot(await this.inviteService.ensureInviteCodeForManagedRobot(robot)),
      ),
    );
    return liveFirst(managed);
  }

  async update(id: string, ownerId: string, input: unknown) {
    return this.applyUpdate(await this.findOwned(id, ownerId), input);
  }

  async updateByStaff(id: string, input: unknown, staffId: string) {
    const robot = await this.findById(id);
    const updated = await this.applyUpdate(robot, input);
    const changed = changedSettings(robot, await this.findById(id));
    if (robot.ownerId !== staffId && changed.length > 0) {
      await this.staffLog.record({
        actorId: staffId,
        action: 'update_robot',
        targetType: 'robot',
        targetId: id,
        target: updated.name,
        detail: `Changed: ${changed.join(', ')}`,
      });
    }
    return updated;
  }

  private async applyUpdate(
    robot: Awaited<ReturnType<RobotsService['findById']>>,
    input: unknown,
  ) {
    const data = parseInput(updateRobotSchema, input);
    await this.assertReadyToGoLive(robot, data);
    const updated = await this.writeHelper.applyRobotUpdate(robot, data);
    await this.robotChanged(robot.id);
    if (accessRules(updated) !== accessRules(robot)) await this.connections.accessChanged(robot.id);
    return this.managedRobot(updated);
  }

  private async assertReadyToGoLive(
    robot: Parameters<typeof goLiveChecks>[0] & { id: string; visibility: string },
    input: UpdateRobotInput,
  ) {
    const next = input.visibility ?? robot.visibility;
    if (next === 'PRIVATE' || next === robot.visibility || robot.visibility === 'PUBLIC') return;
    const checks = goLiveChecks(robot, await this.latestTelemetry(robot.id));
    const missing = GO_LIVE_STEPS.filter(([step]) => !checks[step]);
    if (missing.length === 0) return;
    throw new BadRequestException({
      statusCode: 400,
      code: 'GO_LIVE_INCOMPLETE',
      message: `Not public yet. Still missing: ${missing.map(([, label]) => label).join(', ')}.`,
      missingSteps: missing.map(([step]) => step),
    });
  }

  /** The owner confirms that the emergency stop was tried and works. */
  async confirmEmergencyStopTested(id: string, ownerId: string) {
    await this.findOwned(id, ownerId);
    return this.managedRobot(
      await this.prisma.robot.update({
        where: { id },
        data: { emergencyStopTestedAt: new Date() },
        include: {
          owner: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        },
      }),
    );
  }

  /** Staff hide and disconnect a robot, or allow it again. */
  async setTakenOffline(id: string, takenOffline: boolean) {
    await this.findById(id);
    const robot = await this.prisma.robot.update({
      where: { id },
      data: { takenOffline, ...(takenOffline ? { status: 'OFFLINE', viewerCount: 0 } : {}) },
      select: { id: true, name: true, slug: true, takenOffline: true },
    });
    await this.robotChanged(id);
    if (takenOffline) {
      await this.connections.disconnectRobot(id, 'A moderator took this robot offline.');
      await this.connections.accessChanged(id);
    }
    return robot;
  }

  private async managedRobot<T extends Parameters<typeof toManagedRobot>[0] & { id: string }>(
    robot: T,
  ) {
    return toManagedRobot(robot, await this.latestTelemetry(robot.id));
  }

  private latestTelemetry(id: string) {
    return this.redis.get(`robot:telemetry:${id}:latest`);
  }

  private async findOwned(id: string, ownerId: string) {
    const robot = await this.findById(id);
    if (robot.ownerId !== ownerId) throw new NotFoundException('Robot not found');
    return robot;
  }

  private async robotChanged(id: string) {
    this.forgetPublicDiscovery();
    this.access.invalidateCache(id);
    await this.roomStateHelper.invalidateRealtimeRobot(id);
  }

  async delete(id: string, ownerId: string) {
    const name = await this.deleteWithObjects(id, ownerId);
    await this.robotChanged(id);
    await this.connections.disconnectRobot(id, 'This robot was deleted.');
    this.logger.log(`Robot deleted: ${name}`);
  }

  async deleteByStaff(id: string, staffId: string) {
    const { ownerId, owner } = await this.findById(id);
    const name = await this.deleteWithObjects(id, null);
    await this.robotChanged(id);
    await this.connections.disconnectRobot(id, 'This robot was deleted.');
    this.logger.log(`Robot deleted by staff: ${name}`);
    if (ownerId === staffId) return;
    await this.staffLog.record({
      actorId: staffId,
      action: 'delete_robot',
      targetType: 'robot',
      targetId: id,
      target: name,
      detail: `Owner: ${owner.username}`,
    });
  }

  private async deleteWithObjects(id: string, ownerId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "robots" WHERE id = ${id}::uuid FOR UPDATE`);
      const robot = await tx.robot.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          ownerId: true,
          recordings: { select: { objectKey: true } },
        },
      });
      if (!robot || (ownerId !== null && robot.ownerId !== ownerId)) {
        throw new NotFoundException('Robot not found');
      }
      await this.storageDeletion.enqueue(
        tx,
        this.storageDeletion.recordingBucket,
        robot.recordings.map((recording) => recording.objectKey),
      );
      await this.storageDeletion.enqueue(tx, this.storageDeletion.thumbnailBucket, [
        `robot-thumbnails/${robot.id}/`,
      ]);
      await tx.robot.delete({ where: { id } });
      return robot.name;
    });
  }

  async upsertExternalStreamCamera(
    robotId: string,
    ownerId: string,
    camera: {
      id: string;
      label?: string;
      role?: string;
      enabled?: boolean;
      publishMode?: string;
    },
  ) {
    return this.cameraService.upsertExternalStreamCamera(robotId, ownerId, camera);
  }

  async removeExternalStreamCamera(robotId: string, ownerId: string, cameraId: string) {
    return this.cameraService.removeExternalStreamCamera(robotId, ownerId, cameraId);
  }

  async regenerateClaimToken(id: string, ownerId: string) {
    const result = await this.writeHelper.regenerateClaimToken(await this.findOwned(id, ownerId));
    await this.connections.disconnectRobot(id, 'This robot has a new claim token.');
    return result;
  }

  async regenerateInviteCode(id: string, ownerId: string) {
    const robot = await this.findOwned(id, ownerId);
    if (robot.accessMode !== 'LINK_ONLY' && robot.accessMode !== 'ALLOWED_USERS') {
      throw inputError('accessMode', 'Everyone can enter this room, it has no invite link.');
    }

    const result = await this.writeHelper.regenerateInviteCode(robot);
    // People on the list stay on it. Only the old link stops working.
    if (robot.accessMode === 'LINK_ONLY') await this.connections.accessChanged(id);
    return result;
  }

  async ensureInviteCode(id: string, ownerId: string) {
    const robot = await this.findOwned(id, ownerId);
    if (robot.inviteCode && (robot.accessMode !== 'ALLOWED_USERS' || isJoinCode(robot.inviteCode))) {
      return { id: robot.id, inviteCode: robot.inviteCode };
    }

    return this.writeHelper.regenerateInviteCode(robot);
  }

  async saveRobotThumbnail(id: string, ownerId: string, dataUrl: string) {
    const robot = await this.thumbnail.save(id, ownerId, dataUrl);
    this.forgetPublicDiscovery();
    return this.managedRobot(robot);
  }

  async clearRobotThumbnail(id: string, ownerId: string) {
    await this.thumbnail.clear(id, ownerId);
    this.forgetPublicDiscovery();
  }

  async readRobotThumbnail(id: string, requesterId: string | null) {
    return this.thumbnail.read(id, requesterId);
  }

  async findPrivateBySlugForUser(slug: string, requesterId: string) {
    const robot = await this.slugService.findRobotBySlugAny(slug);
    if (!robot) {
      throw new NotFoundException('Robot not found');
    }

    await this.writeHelper.assertPrivateAccessForRequester(robot, requesterId);
    return toPublicRobot(robot);
  }

  async findPrivateByUsernameAndSlugForUser(username: string, slug: string, requesterId: string) {
    const robot = await this.slugService.findRobotBySlugAny(slug);
    if (!robot) throw new NotFoundException('Robot not found');
    if (robot.owner.username.toLowerCase() !== username.trim().toLowerCase()) {
      throw new NotFoundException('Robot not found');
    }

    await this.writeHelper.assertPrivateAccessForRequester(robot, requesterId);
    return toPublicRobot(robot);
  }

  async getAllowedUsers(robotId: string, ownerId: string): Promise<AllowedUserSummary[]> {
    return this.access.getAllowedUsers(robotId, ownerId);
  }

  async addAllowedUser(
    robotId: string,
    ownerId: string,
    username: string,
  ): Promise<AllowedUserSummary> {
    const added = await this.access.addAllowedUser(robotId, ownerId, username);
    const robot = await this.findById(robotId);
    if (robot.visibility !== 'PRIVATE' && robot.accessMode === 'ALLOWED_USERS' && added.id !== ownerId) {
      await this.notifications.publishSafely({
        userId: added.id,
        kind: 'ROBOT_INVITE',
        category: 'ROBOT',
        title: `${robot.owner.displayName ?? robot.owner.username} invited you to ${robot.name}`,
        body: 'You can enter the room now. The robot is also on your start page.',
        actionUrl: `/robot/${robot.owner.username}/${robot.slug}`,
        dedupeKey: `robot-invite:${robotId}:${added.id}`,
        email: false,
      });
    }
    return added;
  }

  /** Robots of others that this person was added to. */
  async findInvited(userId: string) {
    const robots = await this.prisma.robot.findMany({
      where: {
        accessMode: 'ALLOWED_USERS',
        visibility: { not: 'PRIVATE' },
        takenOffline: false,
        ownerId: { not: userId },
        allowedUsers: { some: { userId } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        owner: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
    });
    return robots.map((robot) => toPublicRobot(robot));
  }

  /** Who is in the room now, asked before a robot becomes private. */
  async peopleInRoom(id: string, ownerId: string): Promise<{ people: string[]; guests: number }> {
    await this.findOwned(id, ownerId);
    const others = this.connections.viewers(id).filter(({ userId }) => userId !== ownerId);
    const people = others.filter(({ userId }) => !userId.startsWith('guest:'));
    return { people: people.map(({ username }) => username), guests: others.length - people.length };
  }

  /** Only for invited people from now on. The signed-in people in the room are put on the list, guests leave. */
  async keepPeopleInRoom(id: string, ownerId: string) {
    const robot = await this.findOwned(id, ownerId);
    await this.access.allowUsers(
      id,
      this.connections
        .viewers(id)
        .map(({ userId }) => userId)
        .filter((userId) => userId !== ownerId && !userId.startsWith('guest:')),
    );
    return this.applyUpdate(robot, { visibility: 'UNLISTED', accessMode: 'ALLOWED_USERS' });
  }

  /** Someone the owner removed knows the invite link, so it gets a new one. */
  async removeAllowedUser(robotId: string, requesterId: string, userId: string) {
    const robot = await this.findById(robotId);
    if (robot.ownerId === requesterId && isJoinCode(robot.inviteCode)) {
      await this.writeHelper.regenerateInviteCode({ id: robotId, accessMode: 'ALLOWED_USERS' });
    }
    const result = await this.access.removeAllowedUser(robotId, requesterId, userId);
    await this.connections.accessChanged(robotId, userId);
    return result;
  }

  async updateStatus(id: string, status: 'ONLINE' | 'OFFLINE' | 'BUSY' | 'MAINTENANCE') {
    const previous = await this.prisma.robot.findUnique({
      where: { id },
      select: { status: true },
    });
    const updated = await this.prisma.robot.update({
      where: { id },
      data: {
        status,
        ...(status === 'ONLINE' ? { lastOnlineAt: new Date() } : {}),
      },
      select: { id: true, name: true, slug: true, status: true, ownerId: true },
    });
    if (previous?.status !== updated.status) {
      this.webhooks.emitRobotStatus(updated);
      if (updated.status === 'OFFLINE') {
        void this.notifications.publishSafely({
          userId: updated.ownerId,
          kind: 'ROBOT_OFFLINE',
          category: 'ROBOT',
          title: `${updated.name} is offline`,
          body: 'Check its power and internet connection.',
          actionUrl: '/dashboard',
          dedupeKey: `robot-offline:${updated.id}:${Date.now()}`,
        });
      }
    }
    return updated;
  }

  async touchHeartbeat(id: string) {
    await this.prisma.robot.updateMany({
      where: {
        id,
        status: { in: ['ONLINE', 'BUSY'] },
      },
      data: {
        lastOnlineAt: new Date(),
      },
    });

    return { id };
  }

  async validateOrBindRobotDevice(robotId: string, deviceKey?: string | null) {
    return this.deviceService.validateOrBindRobotDevice(robotId, deviceKey);
  }

  async findByClaimToken(claimToken: string) {
    return this.deviceService.findByClaimToken(claimToken);
  }

  async validateRobotAuth(robotId: string, deviceHash: string, tokenVersion: number) {
    return this.deviceService.validateRobotAuth(robotId, deviceHash, tokenVersion);
  }

  async enqueueAction(robotId: string, ownerId: string, payload: RobotActionPayload) {
    return this.actionQueueService.enqueueAction(robotId, ownerId, payload);
  }

  /** Staff may send actions to every robot. */
  async enqueueActionByStaff(robotId: string, staffId: string, payload: RobotActionPayload) {
    const action = await this.actionQueueService.enqueueActionForRobot(robotId, payload);
    if (payload.type === 'reset_safety') {
      const robot = await this.findById(robotId);
      if (robot.ownerId !== staffId) {
        await this.staffLog.record({
          actorId: staffId,
          action: 'release_stop',
          targetType: 'robot',
          targetId: robotId,
          target: robot.name,
        });
      }
    }
    return action;
  }

  async consumeActionsByRobotId(robotId: string) {
    return this.actionQueueService.consumeActionsByRobotId(robotId);
  }

  async ingestRobotLogsByRobotId(robotId: string, lines: string[]) {
    await this.findById(robotId);
    return this.telemetry.ingestLogsByRobotId(robotId, lines);
  }

  async ingestRobotTelemetryByRobotId(robotId: string, payload: Readonly<Record<string, unknown>>) {
    await this.findById(robotId);
    return this.telemetry.ingestTelemetryByRobotId(robotId, payload);
  }

  async getRobotTelemetry(robotId: string, ownerId: string) {
    return this.telemetry.getTelemetry(robotId, ownerId);
  }

  async getRobotLogs(robotId: string, ownerId: string) {
    return this.telemetry.getLogs(robotId, ownerId);
  }

  async getAccessPolicy(robotId: string): Promise<RobotAccessPolicy> {
    return this.access.getAccessPolicy(robotId);
  }

  async getStreamPolicy(robotId: string): Promise<RobotStreamPolicy> {
    return this.access.getStreamPolicy(robotId);
  }

  async findByIdCached(id: string) {
    return this.roomStateHelper.findByIdCached(id, async () => {
      const robot = await this.prisma.robot.findUnique({
        where: { id },
        select: { id: true, name: true, ownerId: true, queueMode: true },
      });
      if (!robot) throw new NotFoundException('Robot not found');
      return robot;
    });
  }

  async appendChatMessage(
    robotId: string,
    userId: string | null | undefined,
    content: string,
    timestampMs: number,
    clientMessageId: string,
  ) {
    return this.roomStateHelper.appendChatMessage(
      robotId,
      userId,
      content,
      timestampMs,
      clientMessageId,
    );
  }

  async getRecentChatMessages(robotId: string, limit?: number): Promise<ChatHistoryMessage[]> {
    return this.roomStateHelper.getRecentChatMessages(robotId, limit);
  }

  async getChatHistoryPage(input: {
    robotId: string;
    requesterUserId: string | null;
    guestSessionId?: string;
    roomAccessToken?: string | undefined;
    before?: number;
    beforeId?: string;
    limit?: number;
  }): Promise<ChatHistoryPage> {
    return this.roomStateHelper.getChatHistoryPage(input);
  }

  async issueRoomAccessGrant(input: {
    robotId: string;
    requesterUserId: string | null;
    guestSessionId?: string;
    password?: string;
    inviteCode?: string;
  }): Promise<RoomAccessGrant> {
    return this.access.issueRoomAccessGrant(input);
  }

  async validateRoomAccess(input: {
    robotId: string;
    actorId: string;
    roomAccessToken?: string | undefined;
  }): Promise<boolean> {
    return this.access.validateRoomAccess(input);
  }

  async resolveRoomAccessActorId(
    robotId: string,
    roomAccessToken?: string,
  ): Promise<string | null> {
    return this.access.resolveRoomAccessActorId(robotId, roomAccessToken);
  }

  resolveGuestActorId(guestSessionId?: string): string | null {
    return this.access.resolveGuestActorId(guestSessionId);
  }
}
