import { Inject, Injectable } from '@nestjs/common';
import type { ModerationSummary } from '@botparty/shared';
import { LiveRobots } from '../gateway/live-robots';
import { PrismaService } from '../prisma/prisma.service';
import { staleRobotCutoff } from '../robots/robot-public-state';
import { PlatformUserService } from '../wallet/platform-user.service';
import { ROBOT_REF_SELECT, toRobotRef } from './staff-records';

const MAX_ROOMS = 50;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** What is going on right now, for the first page of the moderation. */
@Injectable()
export class ModerationSummaryService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      report: Pick<PrismaService['report'], 'count'>;
      robot: Pick<PrismaService['robot'], 'count' | 'findMany'>;
      robotModerationEntry: Pick<PrismaService['robotModerationEntry'], 'count'>;
      session: Pick<PrismaService['session'], 'count'>;
      user: Pick<PrismaService['user'], 'count' | 'findMany'>;
    },
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'stoppedBy' | 'turns' | 'viewerCount'>,
    @Inject(PlatformUserService) private readonly platformUser: Pick<PlatformUserService, 'getPlatformUserId'>,
  ) {}

  async get(): Promise<ModerationSummary> {
    const now = new Date();
    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);
    const people = { id: { not: this.platformUser.getPlatformUserId() }, deletedAt: null };
    const [online, robots, users, newUsersThisWeek, turnsToday, openReports, activeRestrictions] = await Promise.all([
      this.prisma.robot.findMany({
        where: { status: { in: ['ONLINE', 'BUSY'] }, lastOnlineAt: { gte: staleRobotCutoff() } },
        select: { ...ROBOT_REF_SELECT, queueEntries: { select: { userId: true } } },
      }),
      this.prisma.robot.count(),
      this.prisma.user.count({ where: people }),
      this.prisma.user.count({ where: { ...people, createdAt: { gte: new Date(now.getTime() - WEEK_MS) } } }),
      this.prisma.session.count({ where: { startedAt: { gte: today } } }),
      this.prisma.report.count({ where: { status: 'OPEN' } }),
      this.prisma.robotModerationEntry.count({
        where: { isActive: true, action: { in: ['BAN', 'TIMEOUT'] }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      }),
    ]);

    const rooms = online
      .map((robot) => {
        const turn = this.live.turns.get(robot.id);
        return {
          robot: toRobotRef(robot),
          watching: this.live.viewerCount(robot.id),
          waiting: robot.queueEntries.filter(({ userId }) => userId !== turn?.userId).length,
          turn,
        };
      })
      .sort((left, right) => right.watching - left.watching || right.waiting - left.waiting)
      .slice(0, MAX_ROOMS);
    const drivers = await this.prisma.user.findMany({
      where: { id: { in: rooms.flatMap(({ turn }) => (turn ? [turn.userId] : [])) } },
      select: { id: true, username: true },
    });
    const driverById = new Map(drivers.map((driver) => [driver.id, driver]));

    return {
      watching: this.live.viewerCount(),
      driving: this.live.turns.size,
      robotsOnline: online.length,
      robots,
      users,
      newUsersThisWeek,
      turnsToday,
      openReports,
      activeRestrictions,
      rooms: await Promise.all(
        rooms.map(async ({ turn, ...room }) => ({
          ...room,
          driver: (turn && driverById.get(turn.userId)) ?? null,
          turnEndsAt: turn ? new Date(turn.expiresAt).toISOString() : null,
          stoppedBy: await this.live.stoppedBy(room.robot.id),
        })),
      ),
    };
  }
}
