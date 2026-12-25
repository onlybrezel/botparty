import { RobotAccessService } from './robot-access.service';

type AccessMode = 'OPEN' | 'PASSWORD' | 'ALLOWED_USERS' | 'LINK_ONLY';
type Visibility = 'PUBLIC' | 'UNLISTED' | 'PRIVATE';

const PUBLIC_VISIBILITIES: readonly Visibility[] = ['PUBLIC', 'UNLISTED'];
const RESTRICTED_ACCESS_MODES: readonly AccessMode[] = ['PASSWORD', 'LINK_ONLY', 'ALLOWED_USERS'];

interface RobotAccessContext {
  id: string;
  ownerId: string;
  visibility: Visibility;
  takenOffline: boolean;
  accessMode: AccessMode;
  accessPassword: string | null;
  inviteCode: string | null;
  allowedUsers: Array<{ userId: string }>;
}

function buildService() {
  const prisma = {
    robot: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    robotAllowedUser: {
      createMany: jest.fn(),
      deleteMany: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
    },
  };

  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
  };

  const service = new RobotAccessService(prisma, redis);
  return { service, prisma, redis };
}

function robotContext(
  overrides: Partial<RobotAccessContext> = {},
): RobotAccessContext {
  return {
    id: 'robot-1',
    ownerId: 'owner-1',
    visibility: 'PUBLIC',
    takenOffline: false,
    accessMode: 'OPEN',
    accessPassword: null,
    inviteCode: null,
    allowedUsers: [],
    ...overrides,
  };
}

describe('RobotAccessService room authorization', () => {
  it('puts a signed-in person on the list who opens the invite link of the list', async () => {
    const enter = async (code: string, requesterUserId: string | null, inviteCode: string) => {
      const { service, prisma } = buildService();
      prisma.robot.findUnique.mockResolvedValue(robotContext({ accessMode: 'ALLOWED_USERS', inviteCode }));
      prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
      const entered = await service
        .issueRoomAccessGrant({ robotId: 'robot-1', requesterUserId, inviteCode: code })
        .then(() => true, () => false);
      return { entered, added: prisma.robotAllowedUser.createMany.mock.calls.length };
    };
    await expect(enter('join-1', 'user-1', 'join-1')).resolves.toEqual({ entered: true, added: 1 });
    await expect(enter('join-0', 'user-1', 'join-1')).resolves.toEqual({ entered: false, added: 0 });
    await expect(enter('join-1', null, 'join-1')).resolves.toEqual({ entered: false, added: 0 });
    // A link from the time when everyone with the link could enter
    await expect(enter('abc', 'user-1', 'abc')).resolves.toEqual({ entered: false, added: 0 });
  });

  it('lets people leave a list, but not remove others', async () => {
    const { service, prisma } = buildService();
    prisma.robot.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    await service.removeAllowedUser('robot-1', 'user-1', 'user-1');
    expect(prisma.robotAllowedUser.deleteMany).toHaveBeenCalledTimes(1);
    await expect(service.removeAllowedUser('robot-1', 'user-1', 'user-2')).rejects.toThrow('Robot not found');
    expect(prisma.robotAllowedUser.deleteMany).toHaveBeenCalledTimes(1);
  });

  const services: RobotAccessService[] = [];

  afterEach(() => {
    for (const service of services.splice(0)) service.onModuleDestroy();
  });

  function setup(overrides: Parameters<typeof robotContext>[0] = {}) {
    const context = buildService();
    services.push(context.service);
    context.prisma.robot.findUnique.mockResolvedValue(robotContext(overrides));
    context.prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    return context;
  }

  it('does not query allowed users with a sentinel UUID for guest actors', async () => {
    const { service, prisma } = setup();

    await expect(
      service.validateRoomAccess({ robotId: 'robot-1', actorId: 'guest:viewer-1' }),
    ).resolves.toBe(true);

    expect(prisma.robot.findUnique).toHaveBeenCalledWith({
      where: { id: 'robot-1' },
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
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('filters allowed users by requester id for authenticated actors', async () => {
    const { service, prisma } = setup({ allowedUsers: [{ userId: 'user-1' }] });

    await expect(
      service.validateRoomAccess({ robotId: 'robot-1', actorId: 'user-1' }),
    ).resolves.toBe(true);

    expect(prisma.robot.findUnique).toHaveBeenCalledWith({
      where: { id: 'robot-1' },
      select: {
        id: true,
        ownerId: true,
        visibility: true,
        takenOffline: true,
        accessMode: true,
        accessPassword: true,
        inviteCode: true,
        allowedUsers: {
          where: { userId: 'user-1' },
          select: { userId: true },
        },
      },
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { role: true },
    });
  });

  it('denies unknown robots', async () => {
    const { service, prisma } = setup();
    prisma.robot.findUnique.mockResolvedValue(null);

    await expect(
      service.validateRoomAccess({ robotId: 'missing', actorId: 'user-1' }),
    ).resolves.toBe(false);
  });

  it.each(PUBLIC_VISIBILITIES)(
    'allows open %s rooms without a grant',
    async (visibility) => {
      const { service } = setup({ visibility });

      await expect(
        service.validateRoomAccess({ robotId: 'robot-1', actorId: 'guest:viewer-1' }),
      ).resolves.toBe(true);
    },
  );

  it.each([
    ['owner-1', 'USER', true],
    ['staff-1', 'ADMIN', true],
    ['user-1', 'USER', false],
    ['guest:viewer-1', null, false],
  ] as const)('enforces private room access for %s', async (actorId, role, expected) => {
    const { service, prisma } = setup({ visibility: 'PRIVATE' });
    prisma.user.findUnique.mockResolvedValue(role ? { role } : null);

    await expect(service.validateRoomAccess({ robotId: 'robot-1', actorId })).resolves.toBe(
      expected,
    );
  });

  it.each(RESTRICTED_ACCESS_MODES)(
    'requires a grant for guests in %s rooms',
    async (accessMode) => {
      const { service } = setup({ accessMode });

      await expect(
        service.validateRoomAccess({ robotId: 'robot-1', actorId: 'guest:viewer-1' }),
      ).resolves.toBe(false);
    },
  );

  it('allows an authenticated allow-list member without a grant', async () => {
    const { service } = setup({
      accessMode: 'ALLOWED_USERS',
      allowedUsers: [{ userId: 'user-1' }],
    });

    await expect(
      service.validateRoomAccess({ robotId: 'robot-1', actorId: 'user-1' }),
    ).resolves.toBe(true);
  });

  it.each(RESTRICTED_ACCESS_MODES)(
    'allows owners and staff in %s rooms without a grant',
    async (accessMode) => {
      const owner = setup({ accessMode });
      const staff = setup({ accessMode });
      staff.prisma.user.findUnique.mockResolvedValue({ role: 'MOD' });

      await expect(
        owner.service.validateRoomAccess({ robotId: 'robot-1', actorId: 'owner-1' }),
      ).resolves.toBe(true);
      await expect(
        staff.service.validateRoomAccess({ robotId: 'robot-1', actorId: 'staff-1' }),
      ).resolves.toBe(true);
    },
  );

  /** Lets grants be issued and read back like in Redis. */
  function keepGrants(redis: ReturnType<typeof buildService>['redis']) {
    const store = new Map<string, string>();
    redis.set.mockImplementation((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    });
    redis.get.mockImplementation((key: string) => Promise.resolve(store.get(key) ?? null));
  }

  it('accepts a grant only from the person it was given to', async () => {
    const { service, redis } = setup({ accessMode: 'LINK_ONLY', inviteCode: 'invite-1' });
    keepGrants(redis);
    const { token } = await service.issueRoomAccessGrant({
      robotId: 'robot-1',
      requesterUserId: 'user-1',
      inviteCode: 'invite-1',
    });

    const check = (actorId: string) =>
      service.validateRoomAccess({ robotId: 'robot-1', actorId, roomAccessToken: token });
    await expect(check('user-1')).resolves.toBe(true);
    await expect(check('user-2')).resolves.toBe(false);
  });

  it.each(['guest:browser-session', 'user-1'])('accepts a guest grant from %s', async (actorId) => {
    const { service, redis } = setup({ accessMode: 'LINK_ONLY', inviteCode: 'invite-1' });
    keepGrants(redis);
    const { token } = await service.issueRoomAccessGrant({
      robotId: 'robot-1',
      requesterUserId: null,
      inviteCode: 'invite-1',
    });

    await expect(
      service.validateRoomAccess({
        robotId: 'robot-1',
        actorId,
        roomAccessToken: token,
      }),
    ).resolves.toBe(true);
  });

  it('ends access from the old invite link when a new one is made', async () => {
    const { service, prisma, redis } = setup({ accessMode: 'LINK_ONLY', inviteCode: 'invite-1' });
    keepGrants(redis);
    const { token } = await service.issueRoomAccessGrant({
      robotId: 'robot-1',
      requesterUserId: 'user-1',
      inviteCode: 'invite-1',
    });
    prisma.robot.findUnique.mockResolvedValue(
      robotContext({ accessMode: 'LINK_ONLY', inviteCode: 'invite-2' }),
    );

    await expect(
      service.validateRoomAccess({ robotId: 'robot-1', actorId: 'user-1', roomAccessToken: token }),
    ).resolves.toBe(false);
    await expect(
      service.issueRoomAccessGrant({ robotId: 'robot-1', requesterUserId: 'user-1', inviteCode: 'invite-1' }),
    ).rejects.toThrow('Invalid invite link');
  });

  it('keeps everyone except the owner and staff out of a robot taken offline', async () => {
    const { service, prisma } = setup({ takenOffline: true });
    const check = (actorId: string) => service.validateRoomAccess({ robotId: 'robot-1', actorId });

    await expect(check('guest:viewer-1')).resolves.toBe(false);
    await expect(check('user-1')).resolves.toBe(false);
    await expect(check('owner-1')).resolves.toBe(true);
    prisma.user.findUnique.mockResolvedValue({ role: 'MOD' });
    await expect(check('staff-1')).resolves.toBe(true);
  });

  it.each([
    [undefined, null],
    ['missing', null],
    ['malformed', null],
    ['wrong-robot', null],
    ['blank-actor', null],
    ['valid', 'guest:viewer-1'],
  ] as const)('validates persisted room grants: %s', async (token, expected) => {
    const { service, redis } = setup();
    const values: Record<string, string | null> = {
      missing: null,
      malformed: '{',
      'wrong-robot': JSON.stringify({ robotId: 'robot-2', actorId: 'guest:viewer-1' }),
      'blank-actor': JSON.stringify({ robotId: 'robot-1', actorId: ' ' }),
      valid: JSON.stringify({ robotId: 'robot-1', actorId: 'guest:viewer-1' }),
    };
    redis.get.mockResolvedValue(token ? values[token] : null);

    await expect(service.resolveRoomAccessActorId('robot-1', token)).resolves.toBe(expected);
  });

  it.each([
    [' Viewer_123 ', 'guest:viewer_123'],
    ['short', null],
    ['contains spaces', null],
    ['x'.repeat(65), null],
    [undefined, null],
  ])('normalizes safe guest session identifiers', (raw, expected) => {
    const { service } = setup();
    expect(service.resolveGuestActorId(raw)).toBe(expected);
  });
});
