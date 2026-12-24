import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateReportInput } from '@botparty/shared';
import { PrismaService } from '../prisma/prisma.service';

const REPORT_SELECT = {
  id: true,
  status: true,
  reason: true,
  details: true,
  createdAt: true,
  resolvedAt: true,
  reporter: { select: { id: true, username: true, displayName: true } },
  robot: { select: { id: true, name: true, slug: true, takenOffline: true } },
  user: { select: { id: true, username: true, displayName: true } },
} as const;

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      report: Pick<PrismaService['report'], 'create' | 'findFirst' | 'findMany' | 'findUnique' | 'updateMany'>;
      robot: Pick<PrismaService['robot'], 'findUnique'>;
      user: Pick<PrismaService['user'], 'findUnique'>;
    },
  ) {}

  async create(reporterId: string, input: CreateReportInput) {
    const [robot, user] = await Promise.all([
      input.robotId
        ? this.prisma.robot.findUnique({ where: { id: input.robotId }, select: { id: true } })
        : null,
      input.userId
        ? this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } })
        : null,
    ]);
    if (input.robotId && !robot) throw new NotFoundException('Robot not found');
    if (input.userId && !user) throw new NotFoundException('User not found');

    // One open report per person and subject, otherwise one account can bury all others.
    const subject = { reporterId, robotId: input.robotId ?? null, userId: input.userId ?? null };
    const open = await this.prisma.report.findFirst({
      where: { ...subject, status: 'OPEN' },
      select: { id: true, status: true, createdAt: true },
    });
    if (open) return open;

    return this.prisma.report.create({
      data: {
        ...subject,
        reason: input.reason,
        details: input.details || null,
      },
      select: { id: true, status: true, createdAt: true },
    });
  }

  list(status: 'OPEN' | 'RESOLVED') {
    return this.prisma.report.findMany({
      where: { status },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: REPORT_SELECT,
    });
  }

  async resolve(id: string, staffId: string) {
    await this.prisma.report.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedAt: new Date(), resolvedById: staffId },
    });
    const report = await this.prisma.report.findUnique({ where: { id }, select: REPORT_SELECT });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }
}
