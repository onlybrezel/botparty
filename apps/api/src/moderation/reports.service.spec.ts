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
    robot: { findUnique: jest.fn().mockResolvedValue({ id: 'robot-1' }) },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  return { prisma, service: new ReportsService(prisma) };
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
    prisma.report.findFirst.mockResolvedValue({ id: 'report-0', status: 'OPEN' });
    await expect(service.create('user-1', { robotId: 'robot-1', reason: 'Spam' })).resolves.toMatchObject({ id: 'report-0' });
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('refuses a report about someone who does not exist', async () => {
    const { service, prisma } = setup();
    await expect(service.create('user-1', { userId: 'gone', reason: 'Spam' })).rejects.toThrow(NotFoundException);
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('remembers who resolved a report', async () => {
    const { service, prisma } = setup();
    await expect(service.resolve('report-1', 'mod-1')).resolves.toMatchObject({ status: 'RESOLVED' });
    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: { id: 'report-1', status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedAt: expect.any(Date), resolvedById: 'mod-1' },
    });
  });
});
