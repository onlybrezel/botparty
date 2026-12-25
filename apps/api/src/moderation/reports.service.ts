import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { CreateReportInput } from '@botparty/shared';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { StaffLogService, personLabel } from './staff-log.service';

const MAX_DETAILS = 1000;
// Holds the site's credits and cannot sign in.
const PLATFORM_USERNAME = '__platform__';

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
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      report: Pick<PrismaService['report'], 'create' | 'findFirst' | 'findMany' | 'findUnique' | 'updateMany'>;
      robot: Pick<PrismaService['robot'], 'findUnique'>;
      user: Pick<PrismaService['user'], 'findMany' | 'findUnique'>;
    },
    @Inject(NotificationsService)
    private readonly notifications: Pick<NotificationsService, 'publishSafely'>,
    @Inject(StaffLogService) private readonly log: Pick<StaffLogService, 'record'>,
  ) {}

  async create(reporterId: string, input: CreateReportInput) {
    const [robot, user] = await Promise.all([
      input.robotId
        ? this.prisma.robot.findUnique({ where: { id: input.robotId }, select: { id: true, name: true } })
        : null,
      input.userId
        ? this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, username: true, displayName: true } })
        : null,
    ]);
    if (input.robotId && !robot) throw new NotFoundException('Robot not found');
    if (input.userId && !user) throw new NotFoundException('User not found');

    // One open report per person and subject, otherwise one account can bury all others.
    const subject = { reporterId, robotId: input.robotId ?? null, userId: input.userId ?? null };
    const open = await this.prisma.report.findFirst({
      where: { ...subject, status: 'OPEN' },
      select: { id: true, status: true, createdAt: true, reason: true, details: true },
    });
    if (open) {
      const { reason, details, ...report } = open;
      const added = [input.reason === reason ? '' : input.reason, input.details].filter(Boolean).join(': ');
      if (!added || details?.includes(added)) return report;
      const { count } = await this.prisma.report.updateMany({
        where: { id: open.id, status: 'OPEN' },
        data: { details: this.append(details, added) },
      });
      // Otherwise somebody has just resolved it.
      if (count > 0) return report;
    }

    const report = await this.prisma.report.create({
      data: {
        ...subject,
        reason: input.reason,
        details: input.details || null,
      },
      select: { id: true, status: true, createdAt: true },
    });
    const about = robot?.name ?? user?.displayName ?? user?.username ?? '';
    void this.notifyStaff(report.id, reporterId, about, input.reason).catch((error: unknown) => {
      this.logger.warn(`Staff not notified of report ${report.id}: ${(error as Error).message}`);
    });
    return report;
  }

  /** The newest text stays whole, older text makes room for it. */
  private append(details: string | null, added: string): string {
    if (!details) return added.slice(0, MAX_DETAILS);
    const room = MAX_DETAILS - added.length - 2;
    const older = details.length <= room ? details : `${details.slice(0, Math.max(room - 1, 0))}…`;
    return `${older}\n\n${added}`.slice(0, MAX_DETAILS);
  }

  private async notifyStaff(reportId: string, reporterId: string, about: string, reason: string) {
    const staff = await this.prisma.user.findMany({
      where: {
        role: { in: ['ADMIN', 'MOD'] },
        isActive: true,
        id: { not: reporterId },
        username: { not: PLATFORM_USERNAME },
      },
      select: { id: true },
    });
    await Promise.all(staff.map(({ id }) => this.notifications.publishSafely({
      userId: id,
      kind: 'NEW_REPORT',
      category: 'ROBOT',
      title: `New report about ${about}`,
      body: reason,
      actionUrl: '/mod?view=reports',
      dedupeKey: `report:${reportId}:${id}`,
    })));
  }

  list(status: 'OPEN' | 'RESOLVED') {
    return this.prisma.report.findMany({
      where: { status },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: REPORT_SELECT,
    });
  }

  async setStatus(id: string, status: 'OPEN' | 'RESOLVED', staffId: string) {
    const resolved = status === 'RESOLVED';
    const { count } = await this.prisma.report.updateMany({
      where: { id, status: resolved ? 'OPEN' : 'RESOLVED' },
      data: { status, resolvedAt: resolved ? new Date() : null, resolvedById: resolved ? staffId : null },
    });
    const report = await this.prisma.report.findUnique({ where: { id }, select: REPORT_SELECT });
    if (!report) throw new NotFoundException('Report not found');
    if (count > 0) {
      const subjects = [report.user && personLabel(report.user), report.robot?.name].filter(Boolean);
      await this.log.record({
        actorId: staffId,
        action: resolved ? 'close_report' : 'reopen_report',
        targetType: 'report',
        targetId: id,
        ...(subjects.length > 0 ? { target: subjects.join(' on ') } : {}),
        detail: report.reason,
      });
    }
    return report;
  }
}
