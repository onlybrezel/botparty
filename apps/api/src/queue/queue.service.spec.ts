import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@botparty/prisma';
import { QueueService } from './queue.service';

const mockPrisma = {
  queueEntry: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn(),
    aggregate: jest.fn(),
  },
  robot: {
    findUnique: jest.fn(),
  },
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
};

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  expire: jest.fn(),
  hset: jest.fn(),
  hgetall: jest.fn(),
  eval: jest.fn(),
  publish: jest.fn().mockResolvedValue(undefined),
  smembers: jest.fn().mockResolvedValue([]),
  sadd: jest.fn(),
  srem: jest.fn(),
};

const mockRobotsService = {
  findById: jest.fn(),
  getAccessPolicy: jest.fn(),
  validateRoomAccess: jest.fn().mockResolvedValue(true),
  resolveGuestActorId: jest.fn().mockReturnValue(null),
};

const mockConfig = {
  get: jest.fn(),
};

const mockLive = {
  currentDriver: jest.fn(),
  getRestriction: jest.fn(),
  isInRoom: jest.fn(),
};

describe('QueueService', () => {
  let service: QueueService;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockPrisma.$transaction.mockImplementation(async (callback: (tx: typeof mockPrisma) => Promise<unknown>) =>
      callback(mockPrisma),
    );
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.robot.findUnique.mockResolvedValue({ queueMode: 'STANDARD' });
    mockPrisma.queueEntry.updateMany.mockResolvedValue({ count: 0 });
    mockRobotsService.validateRoomAccess.mockResolvedValue(true);
    mockRobotsService.resolveGuestActorId.mockReturnValue(null);
    mockRobotsService.findById.mockResolvedValue({
      id: 'robot-1',
      visibility: 'PUBLIC',
      accessMode: 'OPEN',
      status: 'ONLINE',
    });
    mockRobotsService.getAccessPolicy.mockResolvedValue({ control: 'ENABLED' });
    mockRedis.set.mockResolvedValue('OK');
    mockRedis.hgetall.mockResolvedValue({});
    mockRedis.hset.mockResolvedValue(1);
    mockRedis.expire.mockResolvedValue(1);
    mockRedis.eval.mockResolvedValue(1);
    mockRedis.publish.mockResolvedValue(undefined);
    mockRedis.smembers.mockResolvedValue([]);
    mockConfig.get.mockReturnValue(undefined);
    mockLive.currentDriver.mockReturnValue(null);
    mockLive.getRestriction.mockResolvedValue(null);
    mockLive.isInRoom.mockReturnValue(true);


    // Directly instantiate with mocked deps to avoid NestJS DI token issues
    service = new QueueService(
      mockPrisma,
      mockRedis,
      mockRobotsService,
      mockConfig,
      mockLive,
    );
  });

  describe('join', () => {
    it('throws ForbiddenException if control is disabled', async () => {
      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'DISABLED' });

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(ForbiddenException);
    });

    it.each([
      ['BAN', 'You are banned from this robot'],
      ['TIMEOUT', 'You are timed out on this robot'],
    ])('keeps people with an active %s out of the queue', async (action, message) => {
      mockLive.getRestriction.mockResolvedValue({ action });

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(message);
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('tries again after a serialization failure in a raw query', async () => {
      const rawFailure = new Prisma.PrismaClientKnownRequestError(
        'Raw query failed. Code: `40001`. Message: `could not serialize access due to concurrent update`',
        { code: 'P2010', clientVersion: '7.0.0', meta: {} },
      );
      const conflict = new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: '7.0.0' });
      mockPrisma.$transaction.mockRejectedValueOnce(rawFailure).mockRejectedValueOnce(conflict);
      mockPrisma.queueEntry.create.mockResolvedValueOnce({ id: 'entry-1', position: 1 });

      await expect(service.join('robot-1', 'user-1')).resolves.toEqual({ id: 'entry-1', position: 1 });
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(3);

      const broken = new Prisma.PrismaClientKnownRequestError('Raw query failed. Code: `42P01`', {
        code: 'P2010',
        clientVersion: '7.0.0',
      });
      mockPrisma.$transaction.mockRejectedValueOnce(broken);
      await expect(service.leave('robot-1', 'user-1')).rejects.toBe(broken);
    });

    it('throws ForbiddenException if robot is offline', async () => {
      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'ENABLED' });
      mockRobotsService.findById.mockResolvedValueOnce({ status: 'OFFLINE' });

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(ForbiddenException);
    });

    it('throws ForbiddenException if room access is not valid', async () => {
      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'ENABLED' });
      mockRobotsService.findById.mockResolvedValueOnce({ status: 'ONLINE' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(ForbiddenException);
    });

    it('throws ConflictException if user is already in queue', async () => {
      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'ENABLED' });
      mockRobotsService.findById.mockResolvedValueOnce({ status: 'ONLINE' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.findUnique.mockResolvedValueOnce({ id: 'existing' });

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(ConflictException);
    });

    it('rejects join attempts when the per-user queue cap is reached', async () => {
      mockConfig.get.mockImplementation((key: string) =>
        key === 'MAX_ACTIVE_QUEUE_ENTRIES_PER_USER' ? '1' : undefined,
      );
      service = new QueueService(
        mockPrisma,
        mockRedis,
        mockRobotsService,
        mockConfig,
        mockLive,
      );
      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'ENABLED' });
      mockRobotsService.findById.mockResolvedValueOnce({ status: 'ONLINE' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.count.mockResolvedValueOnce(1);

      await expect(service.join('robot-1', 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('creates a new queue entry under row locks, clears stale ballots, and publishes a join event', async () => {
      const createdEntry = {
        id: 'entry-3',
        robotId: 'robot-1',
        userId: 'user-1',
        position: 3,
        isPriority: true,
        user: { id: 'user-1', username: 'alpha', displayName: null, avatarUrl: null },
      };

      mockRobotsService.getAccessPolicy.mockResolvedValueOnce({ control: 'ENABLED' });
      mockRobotsService.findById.mockResolvedValueOnce({ status: 'ONLINE' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.findUnique.mockResolvedValueOnce(null);
      mockPrisma.queueEntry.findFirst.mockResolvedValueOnce({ position: 2 });
      mockPrisma.queueEntry.create.mockResolvedValueOnce(createdEntry);
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'STANDARD' });

      await expect(service.join('robot-1', 'user-1', 'room-token', true)).resolves.toEqual(createdEntry);

      expect(mockPrisma.queueEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            robotId: 'robot-1',
            userId: 'user-1',
            position: 3,
            isPriority: true,
          }),
        }),
      );
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(mockRedis.eval).toHaveBeenCalledWith(
        expect.stringContaining("redis.call('HGETALL'"),
        1,
        'queue:ballots:robot-1',
        'user-1',
      );
      expect(mockRedis.publish).toHaveBeenCalledWith(
        'queue:robot-1',
        expect.stringContaining('"type":"join"'),
      );
      expect(mockPrisma.queueEntry.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('leave', () => {
    it('returns { removed: false } if user is not in queue', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'STANDARD' });
      mockPrisma.queueEntry.findUnique.mockResolvedValueOnce(null);

      const result = await service.leave('robot-1', 'user-1');
      expect(result.removed).toBe(false);
    });

    it('removes the entry without rewriting sparse positions and publishes a leave event', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'STANDARD' });
      mockPrisma.queueEntry.findUnique.mockResolvedValueOnce({ id: 'entry-1' });

      await expect(service.leave('robot-1', 'user-1')).resolves.toEqual({ removed: true });

      expect(mockPrisma.queueEntry.delete).toHaveBeenCalledWith({
        where: { robotId_userId: { robotId: 'robot-1', userId: 'user-1' } },
      });
      expect(mockPrisma.queueEntry.update).not.toHaveBeenCalled();
      expect(mockRedis.eval).toHaveBeenCalledTimes(1);
      expect(mockRedis.publish).toHaveBeenCalledWith(
        'queue:robot-1',
        expect.stringContaining('"type":"leave"'),
      );
    });
  });

  describe('getQueue', () => {
    it('returns queue entries sorted by position', async () => {
      const entries = [
        { id: 'e1', position: 1, userId: 'u1', isPriority: false, votes: 0 },
        { id: 'e2', position: 2, userId: 'u2', isPriority: false, votes: 0 },
      ];
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'STANDARD' });
      mockRedis.smembers.mockResolvedValueOnce([]);
      mockPrisma.queueEntry.findMany.mockResolvedValueOnce(entries);

      const result = await service.getQueue('robot-1');
      expect(result).toHaveLength(2);
    });

    it('never lets votes or priority replace the driver, and counts only voters in the room', async () => {
      const entry = (userId: string, minutes: number, isPriority = false) => ({
        id: `entry-${userId}`, userId, isPriority, joinedAt: new Date(minutes * 60_000),
      });
      mockPrisma.robot.findUnique.mockResolvedValue({ queueMode: 'VOTING' });
      mockPrisma.queueEntry.findMany.mockResolvedValue([
        entry('driver', 3), entry('first', 1), entry('popular', 2),
      ]);
      mockLive.currentDriver.mockReturnValue('driver');
      mockLive.isInRoom.mockImplementation((_robotId: string, userId: string) => userId !== 'gone');
      mockRedis.hgetall.mockResolvedValue({ viewer: 'popular', gone: 'first', popular: 'popular' });

      const queue = await service.getQueue('robot-1');

      expect(queue.map(({ userId, votes, position }) => [userId, votes, position])).toEqual([
        ['driver', 0, 1], ['popular', 1, 2], ['first', 0, 3],
      ]);

      mockPrisma.robot.findUnique.mockResolvedValue({ queueMode: 'FIRST_COME' });
      mockPrisma.queueEntry.findMany.mockResolvedValue([entry('paid', 4, true), entry('driver', 3)]);
      const firstCome = await service.getQueue('robot-1');
      expect(firstCome.map(({ userId }) => userId)).toEqual(['driver', 'paid']);
    });
  });

  describe('getQueueForRequester', () => {
    it('does not disclose private queues when no actor can be resolved', async () => {
      mockRobotsService.findById.mockResolvedValueOnce({
        id: 'robot-1',
        visibility: 'PRIVATE',
        accessMode: 'OPEN',
      });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(service.getQueueForRequester('robot-1', null)).rejects.toThrow(NotFoundException);
    });

    it('does not disclose private queues to authenticated foreign users', async () => {
      mockRobotsService.findById.mockResolvedValueOnce({
        id: 'robot-1',
        visibility: 'PRIVATE',
        accessMode: 'OPEN',
      });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(
        service.getQueueForRequester('robot-1', 'foreign-user'),
      ).rejects.toThrow(NotFoundException);
    });

    it('needs the invitation for a robot that is only open by link', async () => {
      mockRobotsService.findById.mockResolvedValueOnce({ id: 'robot-1', visibility: 'PUBLIC', accessMode: 'LINK_ONLY' });
      mockRobotsService.resolveGuestActorId.mockReturnValueOnce(null);
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(service.getQueueForRequester('robot-1', null)).rejects.toThrow(ForbiddenException);
      expect(mockRobotsService.validateRoomAccess).toHaveBeenLastCalledWith({
        robotId: 'robot-1',
        actorId: 'guest:queue',
        roomAccessToken: undefined,
      });
    });

    it('allows verified guest viewers to read the queue in restricted rooms', async () => {
      const queue = [{ id: 'entry-1', robotId: 'robot-1', userId: 'user-1', position: 1, votes: 0, isPriority: false, joinedAt: new Date(0), expiresAt: null, user: { id: 'user-1', username: 'pilot', displayName: null, avatarUrl: null } }];
      mockRobotsService.findById.mockResolvedValueOnce({
        id: 'robot-1',
        visibility: 'PRIVATE',
        accessMode: 'PASSWORD',
      });
      mockRobotsService.resolveGuestActorId.mockReturnValueOnce('guest:viewer-1');
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      jest.spyOn(service, 'getQueue').mockResolvedValueOnce(queue);

      await expect(service.getQueueForRequester('robot-1', null, 'room-token', 'viewer-1')).resolves.toEqual(queue);

      expect(mockRobotsService.validateRoomAccess).toHaveBeenCalledWith({
        robotId: 'robot-1',
        actorId: 'guest:viewer-1',
        roomAccessToken: 'room-token',
      });
    });
  });

  describe('vote', () => {
    it('throws BadRequestException if user votes for themselves', async () => {
      await expect(service.vote('robot-1', 'user-1', 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException if queue mode is not DEMOCRACY', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'STANDARD' });

      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws ForbiddenException when room access verification fails', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'VOTING', visibility: 'PUBLIC' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow(ForbiddenException);
    });

    it('does not disclose a private voting queue when room access fails', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'VOTING', visibility: 'PRIVATE' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(false);

      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('returns null when the target user is no longer in the queue', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'VOTING' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.findUnique.mockResolvedValueOnce(null);

      await expect(service.vote('robot-1', 'user-2', 'user-1')).resolves.toBeNull();
    });

    it('needs the voter to be in the room and refuses votes for the driver', async () => {
      mockPrisma.robot.findUnique.mockResolvedValue({ queueMode: 'VOTING' });
      mockPrisma.queueEntry.findUnique.mockResolvedValue({ id: 'target-entry', userId: 'user-2' });
      mockLive.isInRoom.mockReturnValue(false);
      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow('Open the robot page to vote');

      mockLive.isInRoom.mockReturnValue(true);
      mockLive.currentDriver.mockReturnValue('user-2');
      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow('This person is already driving');
      expect(mockRedis.hset).not.toHaveBeenCalled();
    });

    it('throws ConflictException when vote cooldown is active', async () => {
      mockPrisma.robot.findUnique.mockResolvedValueOnce({ queueMode: 'VOTING' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.findUnique
        .mockResolvedValueOnce({ id: 'target-entry', userId: 'user-2' });
      mockRedis.set.mockResolvedValueOnce(null);

      await expect(service.vote('robot-1', 'user-2', 'user-1')).rejects.toThrow(ConflictException);
    });

    it('counts the vote of someone who only watches', async () => {
      mockPrisma.robot.findUnique
        .mockResolvedValueOnce({ queueMode: 'VOTING' })
        .mockResolvedValueOnce({ queueMode: 'VOTING' });
      mockRobotsService.validateRoomAccess.mockResolvedValueOnce(true);
      mockPrisma.queueEntry.findUnique
        .mockResolvedValueOnce({ id: 'target-entry', userId: 'user-2' });
      mockPrisma.queueEntry.findMany.mockResolvedValueOnce([
        { id: 'target-entry', userId: 'user-2', votes: 0 },
        { id: 'other-entry', userId: 'user-3', votes: 0 },
      ]);
      mockRedis.hgetall.mockResolvedValueOnce({ 'user-1': 'user-2' });

      await expect(service.vote('robot-1', 'user-2', 'user-1')).resolves.toEqual({
        id: 'target-entry',
        userId: 'user-2',
        votes: 1,
        position: 1,
      });

      expect(mockRedis.hset).toHaveBeenCalledWith('queue:ballots:robot-1', 'user-1', 'user-2');
      expect(mockPrisma.queueEntry.update).not.toHaveBeenCalled();
      expect(mockRedis.publish).toHaveBeenCalledWith(
        'queue:robot-1',
        expect.stringContaining('"type":"vote"'),
      );
    });
  });
});
