import { NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';

function setup() {
  const prisma = {
    report: {
      create: jest.fn().mockResolvedValue({ id: 'report-1' }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ id: 'report-1', status: 'RESOLVED' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    robot: { findUnique: jest.fn().mockResolvedValue({ id: 'robot-1', name: 'Rover' }) },
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{ id: 'mod-1' }, { id: 'admin-1' }]),
    },
  };
  const notifications = { publishSafely: jest.fn().mockResolvedValue(null) };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  return { prisma, notifications, log, service: new ReportsService(prisma, notifications, log) };
}

describe('ReportsService', () => {
  it('stores a report about a robot', async () => {
    const { service, prisma } = setup();
    await service.create('user-1', { robotId: 'robot-1', reason: 'Dangerous', details: 'Drives into people' });
    expect(prisma.report.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          reporterId: 'user-1',
          robotId: 'robot-1',
          userId: null,
          reason: 'Dangerous',
          details: 'Drives into people',
        },
      }),
    );
  });

  it('keeps one open report per person and subject', async () => {
    const { service, prisma } = setup();
    prisma.report.findFirst.mockResolvedValue({ id: 'report-0', status: 'OPEN', reason: 'Spam', details: null });
    await expect(service.create('user-1', { robotId: 'robot-1', reason: 'Spam' })).resolves.toEqual({ id: 'report-0', status: 'OPEN' });
    expect(prisma.report.create).not.toHaveBeenCalled();
    expect(prisma.report.updateMany).not.toHaveBeenCalled();
  });

  it('adds new text to the open report and shortens the older text when it gets too long', async () => {
    const { service, prisma, notifications } = setup();
    const open = { id: 'report-0', status: 'OPEN', reason: 'Spam', details: 'First text' };
    const added = () => prisma.report.updateMany.mock.lastCall?.[0].data.details as string;
    prisma.report.findFirst.mockResolvedValue(open);

    await service.create('user-1', { robotId: 'robot-1', reason: 'Dangerous', details: 'Second text' });
    expect(added()).toBe('First text\n\nDangerous: Second text');
    await service.create('user-1', { robotId: 'robot-1', reason: 'Spam', details: 'First text' });
    expect(prisma.report.updateMany).toHaveBeenCalledTimes(1);

    prisma.report.findFirst.mockResolvedValue({ ...open, details: 'a'.repeat(990) });
    await service.create('user-1', { robotId: 'robot-1', reason: 'Spam', details: 'Newest text' });
    expect(added()).toHaveLength(1000);
    expect(added()).toMatch(/^a+…\n\nNewest text$/);
    expect(notifications.publishSafely).not.toHaveBeenCalled();
  });

  it('opens a new report when the old one was resolved in the meantime', async () => {
    const { service, prisma } = setup();
    prisma.report.findFirst.mockResolvedValue({ id: 'report-0', status: 'OPEN', reason: 'Spam', details: null });
    prisma.report.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.create('user-1', { robotId: 'robot-1', reason: 'Spam', details: 'More' })).resolves.toEqual({ id: 'report-1' });
  });

  it('tells moderators and admins about a new report', async () => {
    const { service, prisma, notifications } = setup();
    await service.create('user-1', { robotId: 'robot-1', reason: 'Dangerous' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { role: { in: ['ADMIN', 'MOD'] }, isActive: true, id: { not: 'user-1' }, username: { not: '__platform__' } },
    }));
    expect(notifications.publishSafely.mock.calls.map(([input]) => input.userId)).toEqual(['mod-1', 'admin-1']);
    expect(notifications.publishSafely).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'NEW_REPORT', title: 'New report about Rover', body: 'Dangerous', actionUrl: '/mod?view=reports',
    }));
  });

  it('refuses a report about someone who does not exist', async () => {
    const { service, prisma } = setup();
    await expect(service.create('user-1', { userId: 'gone', reason: 'Spam' })).rejects.toThrow(NotFoundException);
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('remembers who resolved a report', async () => {
    const { service, prisma, log } = setup();
    prisma.report.findUnique.mockResolvedValue({ id: 'report-1', status: 'RESOLVED', reason: 'Spam', user: { username: 'eve' }, robot: { name: 'Rover' } });
    await expect(service.setStatus('report-1', 'RESOLVED', 'mod-1')).resolves.toMatchObject({ status: 'RESOLVED' });
    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: { id: 'report-1', status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedAt: expect.any(Date), resolvedById: 'mod-1' },
    });
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'close_report', target: 'eve on Rover', detail: 'Spam' }));
  });

  it('opens a report again', async () => {
    const { service, prisma, log } = setup();
    await service.setStatus('report-1', 'OPEN', 'mod-1');
    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: { id: 'report-1', status: 'RESOLVED' },
      data: { status: 'OPEN', resolvedAt: null, resolvedById: null },
    });
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'reopen_report' }));

    prisma.report.updateMany.mockResolvedValue({ count: 0 });
    await service.setStatus('report-1', 'OPEN', 'mod-1');
    expect(log.record).toHaveBeenCalledTimes(1);
  });
});
