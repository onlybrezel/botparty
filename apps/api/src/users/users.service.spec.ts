import * as argon2 from 'argon2';
import { UsersService } from './users.service';
import { Role } from '@botparty/shared';

jest.mock('argon2', () => ({ hash: jest.fn(), verify: jest.fn().mockResolvedValue(true) }));

const connections = {
  accountChanged: jest.fn().mockResolvedValue(undefined),
  disconnectRobot: jest.fn().mockResolvedValue(undefined),
};

const staffLog = { record: jest.fn().mockResolvedValue(undefined) };

const adminActor = {
  sub: 'admin-1',
  username: 'admin',
  role: Role.ADMIN,
  tokenVersion: 0,
};

function createTransaction() {
  return {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      count: jest.fn().mockResolvedValue(1),
      findUnique: jest.fn().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    robot: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    recording: { findMany: jest.fn().mockResolvedValue([]) },
    storageDeletionTask: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
}

function createDatabase(transaction = createTransaction()) {
  const findMany = jest.fn().mockResolvedValue([]);
  return {
    $transaction<T>(callback: (client: typeof transaction) => Promise<T>): Promise<T> {
      return callback(transaction);
    },
    adminAuditLog: { findMany },
    analyticsEvent: { findMany },
    billingIntent: { findMany },
    chatMessage: { findMany },
    payoutRequest: { findMany },
    queueEntry: { findMany },
    recording: { findMany },
    report: { findMany },
    robot: { findMany },
    robotModerationEntry: { findMany },
    session: { findMany },
    transaction: { findMany },
    user: {
      findMany,
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

describe('UsersService staff data minimization', () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const database = createDatabase();
  database.user.findMany = findMany;
  const service = new UsersService(
    database,
    { adminAdjustInTransaction: jest.fn() },
    { getPlatformUserId: () => '00000000-0000-0000-0000-00000000fee5', isPlatformUser: () => false },
    { recordingBucket: '', thumbnailBucket: '', enqueue: jest.fn() },
    connections,
    staffLog,
  );

  beforeEach(() => findMany.mockClear());

  it('does not select contact or finance fields for moderators', async () => {
    await service.listUsersForStaff({ requesterRole: 'MOD', q: 'alex' });
    const query = findMany.mock.calls[0][0];
    expect(query.select).not.toHaveProperty('email');
    expect(query.select).not.toHaveProperty('balance');
    expect(query.select).not.toHaveProperty('credits');
    expect(query.where.OR).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ email: expect.anything() }),
    ]));
  });

  it('selects administrative fields only for administrators', async () => {
    await service.listUsersForStaff({ requesterRole: 'ADMIN' });
    expect(findMany.mock.calls[0][0].select).toMatchObject({ email: true, balance: true, credits: true });
  });

  it('locks staff updates and commits profile and balance ledger changes atomically', async () => {
    const target = {
      id: 'user-1',
      username: 'user',
      email: 'user@example.test',
      role: 'USER',
      isActive: true,
      deletedAt: null,
      balance: 100,
    };
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id?: string } }) => Promise.resolve(
          where.id === 'admin-1'
            ? { id: 'admin-1', role: 'ADMIN', isActive: true }
            : target,
        ));
    tx.user.update.mockResolvedValue({ ...target, displayName: 'Updated', balance: 150 });
    const wallet = { adminAdjustInTransaction: jest.fn().mockResolvedValue({}) };
    const updateService = new UsersService(
      createDatabase(tx),
      wallet,
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      { recordingBucket: '', thumbnailBucket: '', enqueue: jest.fn() },
      connections,
      staffLog,
    );

    await updateService.updateUserByStaff(
      'user-1',
      adminActor,
      { displayName: 'Updated', balance: 150 },
    );

    expect(connections.accountChanged).toHaveBeenCalledWith('user-1');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(wallet.adminAdjustInTransaction).toHaveBeenCalledWith(tx, {
      userId: 'user-1',
      delta: 50,
      reason: 'staff balance set to 150',
      requesterId: 'admin-1',
    });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'user-1' },
      data: { displayName: 'Updated' },
    }));
  });

  it('rejects a staff update when the locked actor has lost the admin role', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id?: string } }) => Promise.resolve(
          where.id === 'admin-1'
            ? { id: 'admin-1', role: 'MOD', isActive: true }
            : { id: 'user-1', role: 'USER', isActive: true, deletedAt: null, balance: 0 },
        ));
    const wallet = { adminAdjustInTransaction: jest.fn() };
    const updateService = new UsersService(
      createDatabase(tx),
      wallet,
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      { recordingBucket: '', thumbnailBucket: '', enqueue: jest.fn() },
      connections,
      staffLog,
    );

    await expect(updateService.updateUserByStaff(
      'user-1',
      adminActor,
      { displayName: 'Updated' },
    )).rejects.toThrow('Admin role required');
    expect(wallet.adminAdjustInTransaction).not.toHaveBeenCalled();
  });

  it('does not reactivate or modify an anonymized account', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id?: string } }) => Promise.resolve(
          where.id === 'admin-1'
            ? { id: 'admin-1', role: 'ADMIN', isActive: true }
            : { id: 'user-1', role: 'USER', isActive: false, deletedAt: new Date(), balance: 0 },
        ));
    const updateService = new UsersService(
      createDatabase(tx),
      { adminAdjustInTransaction: jest.fn() },
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      { recordingBucket: '', thumbnailBucket: '', enqueue: jest.fn() },
      connections,
      staffLog,
    );

    await expect(updateService.updateUserByStaff(
      'user-1',
      adminActor,
      { isActive: true },
    )).rejects.toThrow('Deleted accounts cannot be modified');
  });

  it('queues recording keys and private-media prefixes inside the account-deletion transaction', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockResolvedValue({ id: 'user-1', role: 'USER', isActive: true });
    tx.recording.findMany.mockResolvedValue([
          { objectKey: 'sessions/session-1/camera-a.mp4' },
        ]);
    tx.robot.findMany.mockResolvedValue([{ id: 'robot-1' }]);
    tx.robot.deleteMany.mockResolvedValue({ count: 1 });
    const storageDeletion = {
      recordingBucket: 'botparty-recordings',
      thumbnailBucket: 'botparty-thumbnails',
      enqueue: jest.fn().mockResolvedValue(undefined),
    };
    const database = createDatabase(tx);
    const deletionService = new UsersService(
      database,
      { adminAdjustInTransaction: jest.fn() },
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      storageDeletion,
      connections,
      staffLog,
    );

    const { user } = database;
    user.findUnique.mockResolvedValue({ passwordHash: 'stored' });
    jest.mocked(argon2.verify).mockResolvedValueOnce(false);
    await expect(deletionService.deleteOwnAccount('user-1', 'wrong')).rejects.toMatchObject({
      status: 400,
      response: { field: 'password', message: 'Password is wrong.' },
    });
    expect(tx.robot.deleteMany).not.toHaveBeenCalled();

    await deletionService.deleteOwnAccount('user-1', 'right');

    expect(storageDeletion.enqueue).toHaveBeenCalledWith(
      tx,
      'botparty-recordings',
      ['sessions/session-1/camera-a.mp4'],
    );
    expect(storageDeletion.enqueue).toHaveBeenCalledWith(
      tx,
      'botparty-thumbnails',
      ['avatars/user-1/', 'robot-thumbnails/robot-1/'],
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.robot.deleteMany).toHaveBeenCalledWith({ where: { ownerId: 'user-1' } });
    expect(connections.disconnectRobot).toHaveBeenCalledWith('robot-1', 'This robot was deleted.');
    expect(connections.accountChanged).toHaveBeenCalled();
  });

  it('locks and revalidates both actor and target before a staff deletion', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(
          where.id === 'admin-1'
            ? { id: 'admin-1', role: 'ADMIN', isActive: true }
            : { id: 'user-1', username: 'eve', displayName: 'Eve', role: 'USER', isActive: true },
        ));
    const storageDeletion = {
      recordingBucket: 'botparty-recordings',
      thumbnailBucket: 'botparty-thumbnails',
      enqueue: jest.fn().mockResolvedValue(undefined),
    };
    const deletionService = new UsersService(
      createDatabase(tx),
      { adminAdjustInTransaction: jest.fn() },
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      storageDeletion,
      connections,
      staffLog,
    );

    await deletionService.deleteUserByStaff('user-1', adminActor);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.user.findUnique).toHaveBeenCalledTimes(2);
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' } }));
    expect(staffLog.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'delete_user', target: 'Eve (eve)' }));
  });

  it('logs what an admin changed without the email address or the password', async () => {
    const tx = createTransaction();
    const before = {
      id: 'user-1', username: 'eve', displayName: null, email: 'old@example.test', role: 'USER',
      isActive: true, deletedAt: null, credits: 0, balance: 0,
    };
    tx.user.findUnique.mockImplementation(({ where }: { where: { id?: string } }) => Promise.resolve(
      where.id === 'admin-1' ? { id: 'admin-1', role: 'ADMIN', isActive: true } : where.id ? before : null,
    ));
    tx.user.update.mockResolvedValue({ ...before, email: 'new@example.test', role: 'MOD' });
    staffLog.record.mockClear();
    await staffService(tx).updateUserByStaff('user-1', adminActor, {
      email: 'new@example.test', role: 'MOD', password: 'a-new-password',
    });
    expect(staffLog.record).toHaveBeenCalledWith({
      actorId: 'admin-1', action: 'update_user', targetType: 'user', targetId: 'user-1',
      target: 'eve', detail: 'Role: MOD, Email changed, New password',
    });
  });

  it('rejects a staff deletion when the locked actor no longer has the admin role', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(
          where.id === 'admin-1'
            ? { id: 'admin-1', role: 'MOD', isActive: true }
            : { id: 'user-1', role: 'USER', isActive: true },
        ));
    const deletionService = new UsersService(
      createDatabase(tx),
      { adminAdjustInTransaction: jest.fn() },
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      { enqueue: jest.fn(), recordingBucket: '', thumbnailBucket: '' },
      connections,
      staffLog,
    );

    await expect(deletionService.deleteUserByStaff('user-1', adminActor))
      .rejects.toThrow('Admin role required');
  });

  function staffService(tx: ReturnType<typeof createTransaction>) {
    return new UsersService(
      createDatabase(tx),
      { adminAdjustInTransaction: jest.fn() },
      { isPlatformUser: () => false, getPlatformUserId: () => 'platform' },
      { enqueue: jest.fn(), recordingBucket: '', thumbnailBucket: '' },
      connections,
      staffLog,
    );
  }

  it.each([
    [{ role: 'USER' as const }, 'role'],
    [{ role: 'MOD' as const }, 'role'],
    [{ isActive: false }, 'isActive'],
  ])('does not let an admin lock themselves out with %j', async (input, field) => {
    const tx = createTransaction();
    tx.user.findUnique.mockResolvedValue({ id: 'admin-1', role: 'ADMIN', isActive: true, balance: 0 });

    await expect(staffService(tx).updateUserByStaff('admin-1', adminActor, input)).rejects.toMatchObject({
      status: 400,
      response: { field },
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('does not count the platform account as a remaining admin', async () => {
    const tx = createTransaction();
    tx.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, role: 'ADMIN', isActive: true, balance: 0 }),
    );
    tx.user.count.mockResolvedValue(0);

    await expect(
      staffService(tx).updateUserByStaff('admin-2', adminActor, { role: 'USER' }),
    ).rejects.toThrow('This is the last admin');
    expect(tx.user.count).toHaveBeenCalledWith({
      where: { role: 'ADMIN', isActive: true, id: { notIn: ['admin-2', 'platform'] } },
    });
  });
});
