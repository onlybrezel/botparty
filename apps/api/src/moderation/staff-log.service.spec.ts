import { StaffLogService } from './staff-log.service';

const AT = new Date('2026-12-01T10:00:00.000Z');

function setup() {
  const prisma = {
    adminAuditLog: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
  };
  return { prisma, service: new StaffLogService(prisma) };
}

describe('StaffLogService', () => {
  it('stores readable text next to the IDs', async () => {
    const { service, prisma } = setup();
    await service.record({ actorId: 'mod-1', action: 'ban', targetType: 'user', targetId: 'user-1', target: 'eve on Rover', detail: 'Spam' });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'mod-1', action: 'ban', targetType: 'user', targetId: 'user-1',
        payload: { target: 'eve on Rover', detail: 'Spam' },
      },
    });
  });

  it('does not turn a finished action into an error', async () => {
    const { service, prisma } = setup();
    prisma.adminAuditLog.create.mockRejectedValue(new Error('database gone'));
    await expect(service.record({ actorId: 'mod-1', action: 'ban' })).resolves.toBeUndefined();
  });

  it('lists staff actions, without payouts and also from older versions', async () => {
    const { service, prisma } = setup();
    prisma.adminAuditLog.findMany.mockResolvedValue([
      { id: '2', createdAt: AT, action: 'ban', actor: null, payload: { target: 'eve', detail: null } },
      { id: '1', createdAt: AT, action: 'remove_chat', actor: null, payload: { userId: 'x', removed: 3 } },
    ]);
    await expect(service.list()).resolves.toEqual({
      entries: [
        { id: '2', createdAt: AT.toISOString(), actor: null, action: 'ban', target: 'eve', detail: null },
        { id: '1', createdAt: AT.toISOString(), actor: null, action: 'remove_chat', target: null, detail: null },
      ],
      nextBefore: null,
    });
    const [{ where }] = prisma.adminAuditLog.findMany.mock.calls[0] as [{ where: { action: { in: string[] } } }];
    expect(where.action.in).not.toContain('payout_paid');
  });
});
