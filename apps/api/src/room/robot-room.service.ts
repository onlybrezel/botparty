import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { JwtPayload, RobotActivity, RoomAction } from '@botparty/shared';
import { assertMayModerate, isStaffRole } from '../common/robot-access';
import { LiveRobots } from '../gateway/live-robots';
import { StaffLogService, personLabel, type StaffLogInput } from '../moderation/staff-log.service';
import { restrictionQuery, toRestriction } from '../moderation/staff-records';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { RobotsService } from '../robots/robots.service';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RECENT_DRIVERS = 10;

type Actor = Pick<JwtPayload, 'sub' | 'username' | 'role'>;

/** What the owner and staff do in a room without entering it. */
@Injectable()
export class RobotRoomService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      robotModerationEntry: Pick<PrismaService['robotModerationEntry'], 'findMany'>;
      session: Pick<PrismaService['session'], 'groupBy'>;
      user: Pick<PrismaService['user'], 'findMany' | 'findUnique'>;
    },
    @Inject(RobotsService)
    private readonly robots: Pick<RobotsService, 'enqueueAction' | 'enqueueActionByStaff' | 'findById'>,
    @Inject(QueueService) private readonly queue: Pick<QueueService, 'getQueue'>,
    @Inject(LiveRobots)
    private readonly live: Pick<LiveRobots, 'removeFromLine' | 'stopRobot' | 'stoppedBy' | 'turns' | 'viewerCount'>,
    @Inject(StaffLogService) private readonly log: Pick<StaffLogService, 'record'>,
  ) {}

  async act(robotId: string, action: RoomAction, actor: Actor): Promise<{ ok: true }> {
    const robot = await this.findManaged(robotId, actor);
    switch (action) {
      case 'end-turn': {
        const driverId = this.live.turns.get(robotId)?.userId;
        if (driverId) await this.takeOut(robot, driverId, actor, 'end_turn');
        break;
      }
      case 'clear-line':
        await this.clearLine(robot, actor);
        break;
      case 'stop':
        if (await this.live.stopRobot(robotId, actor.username, actor.sub)) {
          await this.logAsStaff(robot, actor, 'stop_robot', robot.name);
        }
        break;
      case 'release-stop': {
        const release = { type: 'reset_safety' } as const;
        if (robot.ownerId === actor.sub) await this.robots.enqueueAction(robotId, actor.sub, release);
        else await this.robots.enqueueActionByStaff(robotId, actor.sub, release);
        break;
      }
    }
    return { ok: true };
  }

  async removeFromLine(robotId: string, userId: string, actor: Actor): Promise<{ ok: true }> {
    const robot = await this.findManaged(robotId, actor);
    if ((await this.queue.getQueue(robotId)).some((entry) => entry.userId === userId)) {
      await this.takeOut(robot, userId, actor, 'remove_from_line');
    }
    return { ok: true };
  }

  async activity(robotId: string, actor: Actor): Promise<RobotActivity> {
    await this.findManaged(robotId, actor);
    const [queue, week, recent, restrictions, stoppedBy] = await Promise.all([
      this.queue.getQueue(robotId),
      this.prisma.session.groupBy({
        by: ['userId'],
        where: { robotId, startedAt: { gte: new Date(Date.now() - WEEK_MS) } },
        _count: { _all: true },
        _sum: { durationMs: true },
      }),
      this.prisma.session.groupBy({
        by: ['userId'],
        where: { robotId },
        _count: { _all: true },
        _sum: { durationMs: true },
        _max: { startedAt: true },
        orderBy: { _max: { startedAt: 'desc' } },
        take: RECENT_DRIVERS,
      }),
      this.prisma.robotModerationEntry.findMany(restrictionQuery({ robotId })),
      this.live.stoppedBy(robotId),
    ]);
    const turn = this.live.turns.get(robotId);
    const people = await this.prisma.user.findMany({
      where: { id: { in: [...recent.map(({ userId }) => userId), ...(turn ? [turn.userId] : [])] } },
      select: { id: true, username: true, displayName: true },
    });
    const personById = new Map(people.map((person) => [person.id, person]));
    const driver = turn && personById.get(turn.userId);

    return {
      driver: driver ? { id: driver.id, username: driver.username } : null,
      turnEndsAt: turn ? new Date(turn.expiresAt).toISOString() : null,
      stoppedBy,
      watching: this.live.viewerCount(robotId),
      line: queue
        .filter(({ userId }) => userId !== turn?.userId)
        .map(({ user }, index) => ({
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          position: index + 1,
        })),
      week: {
        turns: week.reduce((sum, row) => sum + row._count._all, 0),
        people: week.length,
        driveMs: week.reduce((sum, row) => sum + (row._sum.durationMs ?? 0), 0),
      },
      recentDrivers: recent.flatMap((row) => {
        const person = personById.get(row.userId);
        const lastAt = row._max.startedAt;
        return person && lastAt
          ? [{ ...person, turns: row._count._all, driveMs: row._sum.durationMs ?? 0, lastAt: lastAt.toISOString() }]
          : [];
      }),
      restrictions: restrictions.map(toRestriction),
    };
  }

  /** The owner and staff. For everyone else the robot does not exist. */
  private async findManaged(robotId: string, actor: Actor) {
    const robot = await this.robots.findById(robotId);
    if (robot.ownerId !== actor.sub && !isStaffRole(actor.role)) throw new NotFoundException('Robot not found');
    return robot;
  }

  private async takeOut(
    robot: { id: string; name: string; ownerId: string },
    userId: string,
    actor: Actor,
    action: 'end_turn' | 'remove_from_line',
  ) {
    const person = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, displayName: true, role: true },
    });
    if (robot.ownerId !== actor.sub) assertMayModerate(actor.role, person?.role);
    await this.live.removeFromLine(robot.id, userId);
    await this.logAsStaff(robot, actor, action, `${person ? personLabel(person) : 'Unknown person'} on ${robot.name}`);
  }

  /** Whoever is driving keeps the turn. */
  private async clearLine(robot: { id: string; name: string; ownerId: string }, actor: Actor) {
    const driverId = this.live.turns.get(robot.id)?.userId;
    let waiting = (await this.queue.getQueue(robot.id)).map(({ userId }) => userId).filter((id) => id !== driverId);
    if (robot.ownerId !== actor.sub && actor.role !== 'ADMIN') {
      const admins = await this.prisma.user.findMany({
        where: { id: { in: waiting }, role: 'ADMIN' },
        select: { id: true },
      });
      waiting = waiting.filter((id) => !admins.some((admin) => admin.id === id));
    }
    // From the back, so that nobody gets a turn in between.
    for (const userId of waiting.reverse()) await this.live.removeFromLine(robot.id, userId);
    if (waiting.length > 0) {
      const count = `${waiting.length} ${waiting.length === 1 ? 'person' : 'people'}`;
      await this.logAsStaff(robot, actor, 'clear_line', robot.name, count);
    }
  }

  private async logAsStaff(
    robot: { id: string; ownerId: string },
    actor: Actor,
    action: StaffLogInput['action'],
    target: string,
    detail?: string,
  ) {
    if (robot.ownerId === actor.sub) return;
    await this.log.record({ actorId: actor.sub, action, targetType: 'robot', targetId: robot.id, target, detail });
  }
}
