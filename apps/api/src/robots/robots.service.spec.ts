import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RobotsService } from './robots.service';
import { RobotDeviceService } from './robot-device.service';
import { RobotSlugService } from './robot-slug.service';
import { RobotInviteService } from './robot-invite.service';
import { RobotCameraService } from './robot-camera.service';

// ──────────────────────────────────────────────────────────────
// Shared mock factories
// ──────────────────────────────────────────────────────────────

function buildMockPrisma(overrides: Record<string, unknown> = {}) {
  const {
    robot: robotOverrides,
    controlButton: controlButtonOverrides,
    slugAlias: slugAliasOverrides,
    chatMessage: chatMessageOverrides,
    queueEntry: queueEntryOverrides,
    ...restOverrides
  } = overrides;

  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    robot: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      ...objectOverride(robotOverrides),
    },
    controlButton: {
      createMany: jest.fn().mockResolvedValue(undefined),
      count: jest.fn().mockResolvedValue(0),
      ...objectOverride(controlButtonOverrides),
    },
    slugAlias: {
      deleteMany: jest.fn().mockResolvedValue(undefined),
      findFirst: jest.fn().mockResolvedValue(null),
      ...objectOverride(slugAliasOverrides),
    },
    chatMessage: {
      findMany: jest.fn().mockResolvedValue([]),
      ...objectOverride(chatMessageOverrides),
    },
    queueEntry: {
      count: jest.fn().mockResolvedValue(0),
      ...objectOverride(queueEntryOverrides),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    storageDeletionTask: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    ...restOverrides,
  };
  const database = { ...prisma, $transaction: jest.fn() };
  database.$transaction.mockImplementation(<T>(callback: (tx: typeof prisma) => Promise<T>) =>
    callback(prisma),
  );
  return database;
}

function objectOverride(value: unknown): object {
  return typeof value === 'object' && value !== null ? value : {};
}

function hasObjectProperty<K extends PropertyKey>(
  value: unknown,
  key: K,
): value is Record<K, unknown> {
  return typeof value === 'object' && value !== null && key in value;
}

function buildMockRedis() {
  return {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    hset: jest.fn(),
    hget: jest.fn(),
  };
}

function buildMockConfig(values: Record<string, string> = {}) {
  return {
    get: jest.fn((key: string, defaultVal?: string) => values[key] ?? defaultVal ?? undefined),
    getOrThrow: jest.fn((key: string) => {
      if (key in values) return values[key];
      throw new Error(`Config key not found: ${key}`);
    }),
  };
}

function buildService(
  prismaOverrides?: Record<string, unknown>,
  configValues?: Record<string, string>,
) {
  const mockPrisma = buildMockPrisma(prismaOverrides ?? {});
  const mockRedis = buildMockRedis();
  const mockTelemetry = {
    getLogs: jest.fn(),
    getTelemetry: jest.fn(),
    ingestLogsByRobotId: jest.fn(),
    ingestTelemetryByRobotId: jest.fn(),
  };
  const mockThumbnail = { clear: jest.fn(), read: jest.fn(), save: jest.fn() };
  const mockAccess = {
    invalidateCache: jest.fn(),
    getAccessPolicy: jest.fn(),
    getStreamPolicy: jest.fn(),
    getAllowedUsers: jest.fn(),
    addAllowedUser: jest.fn(),
    allowUsers: jest.fn(),
    removeAllowedUser: jest.fn(),
    issueRoomAccessGrant: jest.fn(),
    validateRoomAccess: jest.fn(),
    resolveGuestActorId: jest.fn(),
    resolveRoomAccessActorId: jest.fn(),
    parseStreamFromMetadata: jest.fn().mockReturnValue({ targetBitrateKbps: 1200, cameras: [] }),
  };
  const mockWebhooks = { emitRobotStatus: jest.fn() };
  const mockChatPersistence = { enqueue: jest.fn() };
  const mockConfig = buildMockConfig(configValues ?? {});
  const mockActionQueue = {
    enqueueAction: jest.fn(),
    enqueueActionForRobot: jest.fn(),
    consumeActionsByRobotId: jest.fn(),
  };

  // Build real sub-services backed by the mock prisma/config
  const deviceService = new RobotDeviceService(mockPrisma, mockConfig);
  const slugService = new RobotSlugService(mockPrisma);
  const inviteService = new RobotInviteService(mockPrisma);
  const cameraService = new RobotCameraService(mockPrisma, mockAccess, mockConfig);
  const mockPlatformUser = {
    getPlatformUserId: jest.fn().mockReturnValue('00000000-0000-0000-0000-00000000fee5'),
    isPlatformUser: jest.fn((id: string) => id === '00000000-0000-0000-0000-00000000fee5'),
  };
  const mockConnections = {
    accessChanged: jest.fn().mockResolvedValue(undefined),
    disconnectRobot: jest.fn().mockResolvedValue(undefined),
    viewers: jest.fn().mockReturnValue([]),
  };
  const mockStorageDeletion = {
    recordingBucket: 'botparty-recordings',
    thumbnailBucket: 'botparty-thumbnails',
    enqueue: jest.fn().mockResolvedValue(undefined),
  };

  const mockNotifications = { publishSafely: jest.fn().mockResolvedValue(null) };
  const mockStaffLog = { record: jest.fn().mockResolvedValue(undefined) };

  const service = new RobotsService(
    mockPrisma,
    mockRedis,
    mockTelemetry,
    mockThumbnail,
    mockAccess,
    mockWebhooks,
    mockChatPersistence,
    mockConfig,
    deviceService,
    slugService,
    inviteService,
    cameraService,
    mockActionQueue,
    mockConnections,
    mockPlatformUser,
    mockNotifications,
    mockStorageDeletion,
    mockStaffLog,
  );

  return {
    service,
    mockPrisma,
    mockRedis,
    mockAccess,
    mockConfig,
    mockActionQueue,
    mockConnections,
    mockNotifications,
    mockStorageDeletion,
    mockStaffLog,
  };
}

// Minimal robot fixture matching the shape returned by prisma includes
interface RobotFixture {
  id: string;
  name: string;
  slug: string;
  slugAliases: unknown[];
  description: string | null;
  tags: string[];
  visibility: string;
  status: string;
  queueMode: 'FIRST_COME' | 'VOTING' | 'DISABLED';
  lastOnlineAt: Date | null;
  ownerId: string;
  claimTokenHash: string;
  deviceTokenVersion: number;
  emergencyStopTestedAt: Date | null;
  takenOffline: boolean;
  viewerCount: number;
  maxTurnTime: number;
  inviteCode: string | null;
  accessMode: string;
  accessPassword: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  owner: { id: string; username: string; displayName: string | null; role: string };
  controlButtons: unknown[];
  recordings?: Array<{ objectKey: string }>;
}

function robotFixture(overrides: Partial<RobotFixture> = {}): RobotFixture {
  return {
    id: 'robot-1',
    name: 'Test Robot',
    slug: 'test-robot',
    slugAliases: [],
    description: null,
    tags: [],
    visibility: 'PUBLIC',
    status: 'ONLINE',
    queueMode: 'FIRST_COME',
    lastOnlineAt: new Date(),
    ownerId: 'owner-1',
    claimTokenHash: 'a'.repeat(64),
    deviceTokenVersion: 0,
    emergencyStopTestedAt: null,
    takenOffline: false,
    viewerCount: 0,
    maxTurnTime: 60_000,
    inviteCode: null,
    accessMode: 'OPEN',
    accessPassword: null,
    metadata: {},
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date(),
    owner: { id: 'owner-1', username: 'owner', displayName: null, role: 'USER' },
    controlButtons: [],
    ...overrides,
  };
}

function createRobotInput(name: string, slug?: string) {
  return { name, ...(slug === undefined ? {} : { slug }) };
}

// ──────────────────────────────────────────────────────────────
// findAll
// ──────────────────────────────────────────────────────────────

describe('RobotsService.findAll', () => {
  it('returns empty array when no robots exist', async () => {
    const { service } = buildService();
    const result = await service.findAll({});
    expect(result).toEqual([]);
  });

  it('coalesces and caches identical public discovery reads', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { service } = buildService({ robot: { findMany } });

    await Promise.all([service.findAll({ sort: 'new' }), service.findAll({ sort: 'new' })]);
    await service.findAll({ sort: 'new' });

    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('does not keep a list that was read while a robot changed', async () => {
    let answer!: (robots: unknown[]) => void;
    const findMany = jest
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }))
      .mockResolvedValue([]);
    const { service } = buildService({
      robot: {
        findMany,
        findUnique: jest.fn().mockResolvedValue(robotFixture()),
        update: jest.fn().mockResolvedValue(robotFixture()),
      },
    });

    const before = service.findAll({});
    await new Promise(setImmediate);
    await service.setTakenOffline('robot-1', true);
    const after = service.findAll({});
    answer([]);
    await Promise.all([before, after]);
    await service.findAll({});
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('counts who is waiting without the driver', async () => {
    const list = async (overrides: Partial<RobotFixture>, queueEntries: number) => {
      const findMany = jest
        .fn()
        .mockResolvedValue([])
        .mockResolvedValueOnce([{ ...robotFixture(overrides), _count: { queueEntries } }]);
      const { service } = buildService({ robot: { findMany, count: jest.fn().mockResolvedValue(1) } });
      return (await service.findAll({}))[0];
    };
    expect((await list({ status: 'BUSY' }, 3))?.waitingCount).toBe(2);
    expect((await list({ status: 'ONLINE' }, 0))?.waitingCount).toBe(0);
    const lastOnlineAt = new Date('2026-01-02T03:04:05Z');
    expect(await list({ status: 'BUSY', lastOnlineAt }, 2)).toMatchObject({
      status: 'OFFLINE',
      waitingCount: 0,
      lastOnlineAt: '2026-01-02T03:04:05.000Z',
    });
  });

  it('passes status filter to prisma as uppercase', async () => {
    const { service, mockPrisma } = buildService();
    await service.findAll({ status: 'online' });
    expect(mockPrisma.robot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: expect.arrayContaining([expect.objectContaining({ status: 'ONLINE' })]) } }),
    );
  });

  it('passes tag filter through to prisma', async () => {
    const { service, mockPrisma } = buildService();
    await service.findAll({ tag: 'cute' });
    expect(mockPrisma.robot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: expect.arrayContaining([expect.objectContaining({ tags: { has: 'cute' } })]) } }),
    );
  });

  it('selects only fields that are part of the public robot contract', async () => {
    const { service, mockPrisma } = buildService();
    await service.findAll({});
    const callArgument: unknown = mockPrisma.robot.findMany.mock.calls[0]?.[0];
    if (!hasObjectProperty(callArgument, 'select')) {
      throw new Error('Expected the public robot query to define a select clause');
    }
    expect(callArgument.select).toMatchObject({ id: true, owner: expect.any(Object) });
    expect(callArgument.select).not.toHaveProperty('deviceTokenVersion');
    expect(callArgument.select).not.toHaveProperty('claimTokenHash');
    expect(callArgument.select).not.toHaveProperty('accessPassword');
  });
});

// ──────────────────────────────────────────────────────────────
// findBySlug
// ──────────────────────────────────────────────────────────────

describe('RobotsService.findBySlug', () => {
  it('throws NotFoundException when no robot matches slug', async () => {
    const { service } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    });
    await expect(service.findBySlug('missing-slug')).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException for PRIVATE robots', async () => {
    const robot = robotFixture({ visibility: 'PRIVATE' });
    const { service } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(robot),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    });
    await expect(service.findBySlug('test-robot')).rejects.toThrow(NotFoundException);
  });

  it('returns public robot data for PUBLIC visibility', async () => {
    const robot = robotFixture({
      visibility: 'PUBLIC',
      status: 'ONLINE',
      lastOnlineAt: new Date(),
    });
    const { service } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(robot),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    });
    const result = await service.findBySlug('test-robot');
    expect(result).toBeDefined();
    expect(result.slug).toBe('test-robot');
  });
});

// ──────────────────────────────────────────────────────────────
// findByClaimToken
// ──────────────────────────────────────────────────────────────

describe('RobotsService.findByClaimToken', () => {
  it('returns null when token not found', async () => {
    const { service } = buildService({ robot: { findUnique: jest.fn().mockResolvedValue(null) } });
    const result = await service.findByClaimToken('unknown');
    expect(result).toBeNull();
  });

  it('returns robot when token is valid and not expired', async () => {
    const robot = robotFixture({ metadata: { claimTokenIssuedAt: new Date().toISOString() } });
    const { service } = buildService(
      { robot: { findUnique: jest.fn().mockResolvedValue(robot) } },
      { ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS: '90' },
    );
    const result = await service.findByClaimToken('claim-token');
    expect(result).toBeDefined();
    expect(result?.id).toBe('robot-1');
  });

  it('refuses an unused claim token after the maximum age', async () => {
    const oldDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000);
    const robot = robotFixture({ metadata: { claimTokenIssuedAt: oldDate.toISOString() } });
    const { service } = buildService(
      { robot: { findUnique: jest.fn().mockResolvedValue(robot) } },
      { ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS: '90' },
    );
    const result = await service.findByClaimToken('claim-token');
    expect(result).toBeNull();
  });

  it('never expires a claim token that is bound to a device', async () => {
    const oldDate = new Date(Date.now() - 900 * 24 * 60 * 60 * 1000);
    const robot = robotFixture({
      metadata: {
        claimTokenIssuedAt: oldDate.toISOString(),
        auth: { boundDeviceHash: 'c'.repeat(64) },
      },
    });
    const { service } = buildService(
      { robot: { findUnique: jest.fn().mockResolvedValue(robot) } },
      { ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS: '90' },
    );
    await expect(service.findByClaimToken('claim-token')).resolves.toMatchObject({ id: 'robot-1' });
  });

  it('ignores expiry when max age is 0 (disabled)', async () => {
    const oldDate = new Date(Date.now() - 1000 * 24 * 60 * 60 * 1000);
    const robot = robotFixture({
      metadata: { claimTokenIssuedAt: oldDate.toISOString() },
      createdAt: oldDate,
    });
    const { service } = buildService(
      { robot: { findUnique: jest.fn().mockResolvedValue(robot) } },
      { ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS: '0' },
    );
    const result = await service.findByClaimToken('claim-token');
    expect(result).toBeDefined();
  });

  it('falls back to robot.createdAt when claimTokenIssuedAt is absent', async () => {
    const robot = robotFixture({ metadata: {}, createdAt: new Date() });
    const { service } = buildService(
      { robot: { findUnique: jest.fn().mockResolvedValue(robot) } },
      { ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS: '90' },
    );
    const result = await service.findByClaimToken('claim-token');
    expect(result).toBeDefined();
  });
});

// ──────────────────────────────────────────────────────────────
// validateOrBindRobotDevice
// ──────────────────────────────────────────────────────────────

describe('RobotsService.validateOrBindRobotDevice', () => {
  const validKey = 'a'.repeat(32);

  it('throws ForbiddenException when deviceKey is shorter than 32 chars', async () => {
    const { service } = buildService();
    await expect(service.validateOrBindRobotDevice('robot-1', 'short')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws NotFoundException when robot does not exist', async () => {
    const { service } = buildService({ robot: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(service.validateOrBindRobotDevice('robot-1', validKey)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('binds device hash on first claim and returns robotId + deviceHash', async () => {
    const robot = robotFixture({ metadata: {} });
    const { service, mockPrisma } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(robot),
        update: jest.fn().mockResolvedValue(robot),
      },
    });
    const result = await service.validateOrBindRobotDevice('robot-1', validKey);
    expect(result.robotId).toBe('robot-1');
    expect(result.deviceHash).toMatch(/^[a-f0-9]{64}$/i);
    expect(mockPrisma.robot.update).toHaveBeenCalledTimes(1);
  });

  it('accepts same device key when already bound without re-updating DB', async () => {
    const { createHash } = await import('crypto');
    const hash = createHash('sha256').update(validKey).digest('hex');
    // Hash is stored at metadata.auth.boundDeviceHash
    const robot = robotFixture({ metadata: { auth: { boundDeviceHash: hash } } });
    const { service, mockPrisma } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(robot),
        update: jest.fn(),
      },
    });
    const result = await service.validateOrBindRobotDevice('robot-1', validKey);
    expect(result.deviceHash).toBe(hash);
    expect(mockPrisma.robot.update).not.toHaveBeenCalled();
  });

  it('rejects a different device key when device is already bound', async () => {
    const differentKey = 'b'.repeat(32);
    const { createHash } = await import('crypto');
    const hash = createHash('sha256').update(validKey).digest('hex');
    // Hash is stored at metadata.auth.boundDeviceHash
    const robot = robotFixture({ metadata: { auth: { boundDeviceHash: hash } } });
    const { service } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot), update: jest.fn() },
    });
    await expect(service.validateOrBindRobotDevice('robot-1', differentKey)).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('RobotsService.getChatHistoryPage', () => {
  it('returns a paginated chat history page with a next cursor', async () => {
    const before = Date.parse('2025-01-05T00:00:00.000Z');
    const rows = [
      {
        userId: 'user-3',
        content: 'third',
        createdAt: new Date('2025-01-04T00:00:03.000Z'),
        user: { username: 'gamma' },
      },
      {
        userId: 'user-2',
        content: 'second',
        createdAt: new Date('2025-01-04T00:00:02.000Z'),
        clientMessageId: 'message-2',
        user: { username: 'beta' },
      },
      {
        userId: 'user-1',
        content: 'first',
        createdAt: new Date('2025-01-04T00:00:01.000Z'),
        user: { username: 'alpha' },
      },
    ];

    const { service, mockPrisma, mockAccess } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue({ id: 'robot-1' }) },
      chatMessage: { findMany: jest.fn().mockResolvedValue(rows) },
    });

    mockAccess.getAccessPolicy.mockResolvedValue({
      video: 'ALL',
      control: 'ALL',
      chat: 'ALL',
    });
    mockAccess.resolveGuestActorId.mockReturnValue('guest:viewer-1');
    mockAccess.validateRoomAccess.mockResolvedValue(true);

    const result = await service.getChatHistoryPage({
      robotId: 'robot-1',
      requesterUserId: null,
      guestSessionId: 'viewer-1',
      before,
      limit: 2,
    });

    expect(mockPrisma.chatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          robotId: 'robot-1',
          deletedAt: null,
          createdAt: { lt: new Date(before) },
        }),
        take: 3,
      }),
    );
    expect(result).toEqual({
      messages: [
        {
          userId: 'user-2',
          username: 'beta',
          content: 'second',
          timestamp: Date.parse('2025-01-04T00:00:02.000Z'),
          clientMessageId: 'message-2',
        },
        {
          userId: 'user-3',
          username: 'gamma',
          content: 'third',
          timestamp: Date.parse('2025-01-04T00:00:03.000Z'),
        },
      ],
      nextCursor: Date.parse('2025-01-04T00:00:02.000Z'),
      hasMore: true,
    });
  });

  it('rejects guest chat history requests when chat requires authentication', async () => {
    const { service, mockAccess } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue({ id: 'robot-1' }) },
    });

    mockAccess.getAccessPolicy.mockResolvedValue({
      video: 'ALL',
      control: 'ALL',
      chat: 'AUTHENTICATED',
    });
    mockAccess.validateRoomAccess.mockResolvedValue(true);

    await expect(
      service.getChatHistoryPage({
        robotId: 'robot-1',
        requesterUserId: null,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('does not disclose private chat history when room access is denied', async () => {
    const { service, mockAccess } = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue({ id: 'private-robot', visibility: 'PRIVATE' }),
      },
    });
    mockAccess.validateRoomAccess.mockResolvedValue(false);

    await expect(
      service.getChatHistoryPage({
        robotId: 'private-robot',
        requesterUserId: 'foreign-user',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(mockAccess.getAccessPolicy).not.toHaveBeenCalled();
  });
});

// ──────────────────────────────────────────────────────────────
// Profanity filter
// ──────────────────────────────────────────────────────────────

describe('RobotsService profanity filter', () => {
  it('create() rejects robot name containing a blocked term', async () => {
    const { service } = buildService();
    await expect(service.create('owner-1', createRobotInput('fuck robot'))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('create() rejects robot name containing unicode-obfuscated profanity', async () => {
    const { service } = buildService();
    // NFKD normalization strips the diacritic: 'f\u00fcck' → 'fuck'
    await expect(service.create('owner-1', createRobotInput('f\u00fcck this'))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('create() rejects when the owner reached the robot cap', async () => {
    const { service } = buildService(
      {
        robot: {
          count: jest.fn().mockResolvedValue(2),
        },
      },
      { MAX_ROBOTS_PER_OWNER: '2' },
    );

    await expect(service.create('owner-1', createRobotInput('Cap reached'))).rejects.toThrow(
      BadRequestException,
    );
  });
});

// ──────────────────────────────────────────────────────────────
// Slug management
// ──────────────────────────────────────────────────────────────

describe('RobotsService slug management', () => {
  it('create() throws ConflictException when the requested slug is already taken', async () => {
    const existingRobot = robotFixture({ slug: 'my-slug' });
    const { service } = buildService({
      robot: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(existingRobot),
        create: jest.fn(),
      },
    });
    await expect(
      service.create('owner-1', createRobotInput('Safe Name', 'my-slug')),
    ).rejects.toThrow(ConflictException);
  });
});

// ──────────────────────────────────────────────────────────────
// Status normalization (via findAll)
// ──────────────────────────────────────────────────────────────

describe('RobotsService status normalization', () => {
  it('marks ONLINE robot as OFFLINE when lastOnlineAt is stale (>45s ago)', async () => {
    const staleDate = new Date(Date.now() - 60_000);
    const robot = robotFixture({ status: 'ONLINE', lastOnlineAt: staleDate });
    const { service } = buildService({ robot: { findMany: jest.fn().mockResolvedValue([robot]) } });
    const result = await service.findAll({});
    const normalized = result[0];
    expect(normalized?.status).toBe('OFFLINE');
  });

  it('keeps ONLINE status when lastOnlineAt is recent', async () => {
    const recentDate = new Date(Date.now() - 5_000);
    const robot = robotFixture({ status: 'ONLINE', lastOnlineAt: recentDate });
    const { service } = buildService({ robot: { findMany: jest.fn().mockResolvedValue([robot]) } });
    const result = await service.findAll({});
    const normalized = result[0];
    expect(normalized?.status).toBe('ONLINE');
  });

  it('marks robot as OFFLINE when lastOnlineAt is null', async () => {
    const robot = robotFixture({ status: 'ONLINE', lastOnlineAt: null });
    const { service } = buildService({ robot: { findMany: jest.fn().mockResolvedValue([robot]) } });
    const result = await service.findAll({});
    const normalized = result[0];
    expect(normalized?.status).toBe('OFFLINE');
  });
});

// ──────────────────────────────────────────────────────────────
// findByIdCached
// ──────────────────────────────────────────────────────────────

describe('RobotsService.findByIdCached', () => {
  it('returns a valid narrow realtime record from cache without querying Prisma', async () => {
    const cached = {
      id: 'robot-1',
      name: 'Test Robot',
      ownerId: 'owner-1',
      queueMode: 'FIRST_COME',
    };
    const { service, mockPrisma, mockRedis } = buildService();
    mockRedis.get.mockResolvedValue(JSON.stringify(cached));

    await expect(service.findByIdCached('robot-1')).resolves.toEqual(cached);
    expect(mockPrisma.robot.findUnique).not.toHaveBeenCalled();
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('queries prisma and caches result when cache is empty', async () => {
    const robot = robotFixture();
    const { service, mockPrisma, mockRedis } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot) },
    });
    mockRedis.get.mockResolvedValue(null);

    await service.findByIdCached('robot-1');
    expect(mockPrisma.robot.findUnique).toHaveBeenCalledTimes(1);
    expect(mockPrisma.robot.findUnique).toHaveBeenCalledWith({
      where: { id: 'robot-1' },
      select: { id: true, name: true, ownerId: true, queueMode: true },
    });
    expect(mockRedis.set).toHaveBeenCalledTimes(1);
  });

  it.each([
    '{ invalid json {{',
    JSON.stringify({
      id: 'robot-1',
      name: 'Test Robot',
      ownerId: 'owner-1',
      queueMode: 'UNSUPPORTED',
    }),
  ])('deletes invalid cache payload and re-fetches from Prisma', async (cachedPayload) => {
    const robot = robotFixture();
    const { service, mockPrisma, mockRedis } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot) },
    });
    mockRedis.get.mockResolvedValue(cachedPayload);

    await service.findByIdCached('robot-1');
    expect(mockRedis.del).toHaveBeenCalledWith('robot:realtime:robot-1');
    expect(mockPrisma.robot.findUnique).toHaveBeenCalledTimes(1);
  });

  it('throws NotFoundException when robot is not in cache or DB', async () => {
    const { service } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    await expect(service.findByIdCached('ghost-id')).rejects.toThrow(NotFoundException);
  });
});

// ──────────────────────────────────────────────────────────────
// update() ownership check
// ──────────────────────────────────────────────────────────────

describe('RobotsService.delete object cleanup', () => {
  it('queues recording keys and the thumbnail prefix before deleting the robot', async () => {
    const robot = robotFixture({
      recordings: [{ objectKey: 'sessions/session-1/front.mp4' }],
    });
    const { service, mockPrisma, mockRedis, mockStorageDeletion } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot) },
    });
    mockPrisma.robot.delete.mockResolvedValue(robot);

    await expect(service.delete(robot.id, robot.ownerId)).resolves.toBeUndefined();

    const transactionClient = mockStorageDeletion.enqueue.mock.calls[0]?.[0];
    expect(transactionClient).toBeDefined();
    expect(mockStorageDeletion.enqueue).toHaveBeenNthCalledWith(
      1,
      transactionClient,
      'botparty-recordings',
      ['sessions/session-1/front.mp4'],
    );
    expect(mockStorageDeletion.enqueue).toHaveBeenNthCalledWith(
      2,
      transactionClient,
      'botparty-thumbnails',
      ['robot-thumbnails/robot-1/'],
    );
    expect(mockPrisma.robot.delete).toHaveBeenCalledWith({ where: { id: robot.id } });
    expect(mockRedis.del).toHaveBeenCalledWith('robot:realtime:robot-1');
  });

  it('conceals a foreign robot without deleting or queueing its objects', async () => {
    const robot = robotFixture({ recordings: [] });
    const { service, mockPrisma, mockStorageDeletion } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot) },
    });

    await expect(service.delete(robot.id, 'foreign-user')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(mockStorageDeletion.enqueue).not.toHaveBeenCalled();
    expect(mockPrisma.robot.delete).not.toHaveBeenCalled();
  });
});

describe('RobotsService.update ownership check', () => {
  it('conceals a foreign robot with the same response as a missing robot', async () => {
    const robot = robotFixture({ ownerId: 'owner-1' });
    const { service } = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(robot) },
    });
    await expect(service.update('robot-1', 'different-user', {})).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('RobotsService private owner isolation', () => {
  it('uses the same not-found response for a missing and a foreign private robot', async () => {
    const privateRobot = robotFixture({ visibility: 'PRIVATE', ownerId: 'owner-1' });
    const foreign = buildService({
      robot: { findUnique: jest.fn().mockResolvedValue(privateRobot) },
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'USER' }) },
    });
    await expect(
      foreign.service.findPrivateBySlugForUser('test-robot', 'user-2'),
    ).rejects.toBeInstanceOf(NotFoundException);

    const missing = buildService({
      robot: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    });
    await expect(
      missing.service.findPrivateBySlugForUser('missing-robot', 'user-2'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('RobotsService invited people', () => {
  const anna = { userId: 'anna', username: 'anna' };
  const inRoom = [{ userId: 'owner-1', username: 'owner' }, anna, { userId: 'guest:1', username: 'Guest' }];

  function withRobot(overrides: Partial<RobotFixture> = {}) {
    const robot = robotFixture({ emergencyStopTestedAt: new Date(), ...overrides });
    const update = jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...robot, ...data }),
    );
    const findUnique = jest.fn(({ where }: { where: { id?: string } }) => Promise.resolve(where.id ? robot : null));
    const built = buildService({ robot: { findUnique, update } });
    built.mockConnections.viewers.mockReturnValue(inRoom);
    return { ...built, update };
  }

  it('names the people in the room without the owner, and only to the owner', async () => {
    const { service } = withRobot();
    await expect(service.peopleInRoom('robot-1', 'owner-1')).resolves.toEqual({ people: ['anna'], guests: 1 });
    await expect(service.peopleInRoom('robot-1', 'anna')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('puts signed-in people on the list before the room closes for everyone else', async () => {
    const { service, mockAccess, mockConnections, update } = withRobot();
    const order: string[] = [];
    mockAccess.allowUsers.mockImplementation(async () => void order.push('list'));
    mockConnections.accessChanged.mockImplementation(async () => void order.push('closed'));

    await expect(service.keepPeopleInRoom('robot-1', 'anna')).rejects.toBeInstanceOf(NotFoundException);
    const robot = await service.keepPeopleInRoom('robot-1', 'owner-1');
    expect(robot).toMatchObject({ visibility: 'UNLISTED', accessMode: 'ALLOWED_USERS' });
    expect(mockAccess.allowUsers).toHaveBeenCalledWith('robot-1', ['anna']);
    expect(update).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['list', 'closed']);
  });

  it('gives the robot a new invite link when the owner removes a person, not when a person leaves', async () => {
    const { service, update, mockAccess, mockConnections } = withRobot({ accessMode: 'ALLOWED_USERS', inviteCode: 'join-1' });
    mockAccess.removeAllowedUser.mockResolvedValue({ ok: true });
    await service.removeAllowedUser('robot-1', 'anna', 'anna');
    expect(update).not.toHaveBeenCalled();

    await service.removeAllowedUser('robot-1', 'owner-1', 'anna');
    const inviteCode = update.mock.calls[0]?.[0].data['inviteCode'];
    expect(inviteCode).toMatch(/^join-/);
    expect(inviteCode).not.toBe('join-1');
    // The others keep their video.
    expect(mockConnections.accessChanged).toHaveBeenLastCalledWith('robot-1', 'anna');
  });

  it('tells a person about the invite only when they can enter', async () => {
    const add = async (overrides: Partial<RobotFixture>) => {
      const { service, mockAccess, mockNotifications } = withRobot(overrides);
      mockAccess.addAllowedUser.mockResolvedValue({ id: 'anna', username: 'anna', displayName: null });
      await service.addAllowedUser('robot-1', 'owner-1', 'anna');
      return mockNotifications.publishSafely.mock.calls;
    };
    await expect(add({ visibility: 'PRIVATE', accessMode: 'ALLOWED_USERS' })).resolves.toEqual([]);
    await expect(add({ visibility: 'UNLISTED', accessMode: 'ALLOWED_USERS' })).resolves.toEqual([
      [expect.objectContaining({ userId: 'anna', kind: 'ROBOT_INVITE', email: false })],
    ]);
  });
});

describe('RobotsService create and update', () => {
  const freshTelemetry = (values: Record<string, unknown>) =>
    JSON.stringify({ ts: Date.now(), ...values });

  function withRobot(overrides: Partial<RobotFixture> = {}) {
    const robot = robotFixture({ visibility: 'PRIVATE', ...overrides });
    const update = jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...robot, ...data }),
    );
    const built = buildService({ robot: { findUnique: jest.fn().mockResolvedValue(robot), update } });
    return { ...built, robot, update };
  }

  it('creates every robot as private, open to viewers, and shows the claim token once', async () => {
    const create = jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...robotFixture(), ...data }),
    );
    const { service } = buildService({ robot: { create } });

    const robot = await service.create('owner-1', { name: 'Garden Rover', visibility: 'PUBLIC' });

    expect(robot.visibility).toBe('PRIVATE');
    expect(robot.claimToken).toMatch(/^[a-f0-9]{64}$/);
    expect(robot.metadata.access).toEqual({ video: 'ALL', control: 'AUTHENTICATED', chat: 'AUTHENTICATED' });
    expect(robot.goLive).toEqual({
      connected: true,
      camera: false,
      command: false,
      emergencyStopTested: false,
    });
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ name: 'Rover', slug: 'No Spaces!' }, 'slug'],
    [{ name: 'Rover', maxTurnTime: 1 }, 'maxTurnTime'],
    [{ name: 'Rover', accessMode: 'PASSWORD' }, 'accessPassword'],
    [{ name: 'fuck robot' }, 'name'],
  ])('answers wrong input %j with 400 and the field', async (input, field) => {
    const { service } = buildService();
    await expect(service.create('owner-1', input)).rejects.toMatchObject({
      status: 400,
      response: { field, message: expect.any(String) },
    });
  });

  it('changes only the values that were sent', async () => {
    const access = { video: 'DISABLED', control: 'ALL', chat: 'DISABLED' };
    const { service, update } = withRobot({
      queueMode: 'VOTING',
      tags: ['outdoor'],
      metadata: { access, stream: { targetBitrateKbps: 900 }, auth: { boundDeviceHash: 'd'.repeat(64) } },
    });

    await service.update('robot-1', 'owner-1', { description: '' });
    expect(update.mock.calls[0]?.[0].data).toEqual({
      description: '',
      accessPassword: null,
      inviteCode: null,
    });

    await service.update('robot-1', 'owner-1', { acl: { chat: 'ALL' } });
    expect(update.mock.calls[1]?.[0].data['metadata']).toEqual({
      access: { ...access, chat: 'ALL' },
      stream: { targetBitrateKbps: 900 },
      auth: { boundDeviceHash: 'd'.repeat(64) },
    });
  });

  it('needs a password before a room becomes a password room', async () => {
    const { service, update } = withRobot();
    await expect(
      service.update('robot-1', 'owner-1', { accessMode: 'PASSWORD' }),
    ).rejects.toMatchObject({ status: 400, response: { field: 'accessPassword' } });
    expect(update).not.toHaveBeenCalled();
  });

  it('never returns the bound device, the password or token hashes', async () => {
    const { service } = withRobot({
      accessMode: 'PASSWORD',
      accessPassword: 'stored-password-hash',
      claimTokenHash: 'stored-claim-hash',
      metadata: {
        claimTokenIssuedAt: '2026-01-01T00:00:00.000Z',
        auth: { boundDeviceHash: 'stored-device-hash' },
      },
    });
    const body = JSON.stringify(await service.update('robot-1', 'owner-1', { name: 'Rover' }));
    expect(body).not.toMatch(/stored-|boundDevice|claimTokenIssuedAt|deviceTokenVersion/);
  });

  it('lists the missing steps and goes public once all four are done', async () => {
    const incomplete = withRobot({ status: 'ONLINE', lastOnlineAt: new Date() });
    incomplete.mockRedis.get.mockResolvedValue(freshTelemetry({ cameraFrames: 0, commandsReceived: 3 }));
    for (const visibility of ['PUBLIC', 'UNLISTED']) {
      await expect(incomplete.service.update('robot-1', 'owner-1', { visibility })).rejects.toMatchObject({
        status: 400,
        response: { code: 'GO_LIVE_INCOMPLETE', missingSteps: ['camera', 'emergencyStopTested'] },
      });
    }

    const ready = withRobot({ emergencyStopTestedAt: new Date() });
    ready.mockRedis.get.mockResolvedValue(freshTelemetry({ cameraFrames: 25, commandsReceived: 3 }));
    await expect(ready.service.update('robot-1', 'owner-1', { visibility: 'PUBLIC' })).resolves.toMatchObject({
      visibility: 'PUBLIC',
    });
  });

  it('records the emergency stop test only for the owner', async () => {
    const { service, update } = withRobot();
    await expect(service.confirmEmergencyStopTested('robot-1', 'someone')).rejects.toThrow(NotFoundException);
    await expect(service.confirmEmergencyStopTested('robot-1', 'owner-1')).resolves.toMatchObject({
      goLive: { emergencyStopTested: true },
    });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('disconnects a robot that staff take offline and leaves it alone when allowed again', async () => {
    const { service, mockConnections } = withRobot();
    await expect(service.setTakenOffline('robot-1', true)).resolves.toMatchObject({ takenOffline: true });
    expect(mockConnections.disconnectRobot).toHaveBeenCalledWith('robot-1', expect.any(String));
    await expect(service.setTakenOffline('robot-1', false)).resolves.toMatchObject({ takenOffline: false });
    expect(mockConnections.disconnectRobot).toHaveBeenCalledTimes(1);
  });

  it('checks the people in the room again when the access rules change, not for other changes', async () => {
    const { service, mockConnections } = withRobot();
    await service.update('robot-1', 'owner-1', { description: 'New text' });
    expect(mockConnections.accessChanged).not.toHaveBeenCalled();
    await service.update('robot-1', 'owner-1', { accessMode: 'ALLOWED_USERS' });
    expect(mockConnections.accessChanged).toHaveBeenCalledWith('robot-1');
    await service.removeAllowedUser('robot-1', 'owner-1', 'user-1');
    await service.setTakenOffline('robot-1', true);
    expect(mockConnections.accessChanged).toHaveBeenCalledTimes(3);
  });

  it('lists live robots before the others', async () => {
    const old = new Date('2020-01-01');
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([robotFixture({ id: 'live' })])
      .mockResolvedValueOnce([robotFixture({ id: 'offline', lastOnlineAt: old })]);
    const { service } = buildService({ robot: { count: jest.fn().mockResolvedValue(1), findMany } });
    const robots = await service.findAll({ limit: '10' });
    expect(robots.map(({ id }) => id)).toEqual(['live', 'offline']);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 9, skip: 0 }));

    const owned = buildService({
      robot: {
        findMany: jest.fn().mockResolvedValue([
          robotFixture({ id: 'offline', lastOnlineAt: old }),
          robotFixture({ id: 'live' }),
        ]),
      },
    });
    expect((await owned.service.findByOwner('owner-1')).map(({ id }) => id)).toEqual(['live', 'offline']);
  });
});
