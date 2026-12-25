import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PersonDetails } from '@botparty/shared';
import { AuthService } from '../auth/auth.service';
import { assertMayModerate } from '../common/robot-access';
import { LiveRobots } from '../gateway/live-robots';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePublicRobotStatus } from '../robots/robot-public-state';
import { PlatformUserService } from '../wallet/platform-user.service';
import type { StaffActor } from './staff-chat.service';
import { StaffLogService, personLabel } from './staff-log.service';
import { ROBOT_REF_SELECT, restrictionQuery, toRestriction, toRobotRef } from './staff-records';

/** What staff see about a person, and how they reach them. */
@Injectable()
export class PeopleService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: {
      chatMessage: Pick<PrismaService['chatMessage'], 'count'>;
      report: Pick<PrismaService['report'], 'findMany'>;
      robot: Pick<PrismaService['robot'], 'findUnique'>;
      robotModerationEntry: Pick<PrismaService['robotModerationEntry'], 'findMany'>;
      session: Pick<PrismaService['session'], 'count'>;
      user: Pick<PrismaService['user'], 'findUnique'>;
    },
    @Inject(PlatformUserService) private readonly platformUser: Pick<PlatformUserService, 'isPlatformUser'>,
    @Inject(NotificationsService) private readonly notifications: Pick<NotificationsService, 'publish'>,
    @Inject(AuthService) private readonly auth: Pick<AuthService, 'revokeRefreshTokens'>,
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'accountChanged'>,
    @Inject(StaffLogService) private readonly log: Pick<StaffLogService, 'record'>,
  ) {}

  async details(id: string, staff: StaffActor): Promise<PersonDetails> {
    const [person, turns, messages, restrictions, reports] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          username: true,
          displayName: true,
          role: true,
          isActive: true,
          createdAt: true,
          lastLoginAt: true,
          email: true,
          emailVerified: true,
          robots: {
            orderBy: { createdAt: 'desc' },
            select: { ...ROBOT_REF_SELECT, status: true, lastOnlineAt: true, takenOffline: true },
          },
        },
      }),
      this.prisma.session.count({ where: { userId: id } }),
      this.prisma.chatMessage.count({ where: { userId: id } }),
      this.prisma.robotModerationEntry.findMany(restrictionQuery({ userId: id })),
      // About the person, or about one of their robots.
      this.prisma.report.findMany({
        where: { OR: [{ userId: id }, { userId: null, robot: { ownerId: id } }] },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          reason: true,
          details: true,
          status: true,
          createdAt: true,
          robot: { select: ROBOT_REF_SELECT },
        },
      }),
    ]);
    if (!person || this.platformUser.isPlatformUser(id)) throw new NotFoundException('User not found');

    return {
      id: person.id,
      username: person.username,
      displayName: person.displayName,
      role: person.role,
      isActive: person.isActive,
      createdAt: person.createdAt.toISOString(),
      lastLoginAt: person.lastLoginAt?.toISOString() ?? null,
      email: staff.role === 'ADMIN' ? person.email : null,
      emailVerified: person.emailVerified,
      robots: person.robots.map((robot) => ({
        ...toRobotRef(robot),
        status: normalizePublicRobotStatus(robot.status, robot.lastOnlineAt),
        takenOffline: robot.takenOffline,
      })),
      turns,
      messages,
      restrictions: restrictions.map(toRestriction),
      reports: reports.map((report) => ({
        ...report,
        createdAt: report.createdAt.toISOString(),
        robot: report.robot && toRobotRef(report.robot),
      })),
    };
  }

  async messagePerson(id: string, text: string, staff: StaffActor): Promise<{ sent: true }> {
    const person = await this.findPerson(id);
    await this.send(person, staff, { title: 'Message from the moderators', body: text });
    await this.log.record({
      actorId: staff.sub,
      action: 'message_person',
      targetType: 'user',
      targetId: id,
      target: personLabel(person),
    });
    return { sent: true };
  }

  async messageOwner(robotId: string, text: string, staff: StaffActor): Promise<{ sent: true }> {
    const robot = await this.prisma.robot.findUnique({
      where: { id: robotId },
      select: { name: true, ownerId: true },
    });
    if (!robot) throw new NotFoundException('Robot not found');
    const owner = await this.findPerson(robot.ownerId);
    await this.send(owner, staff, {
      title: `Message from the moderators about ${robot.name}`,
      body: text,
      actionUrl: `/dashboard?robot=${robotId}`,
    });
    await this.log.record({
      actorId: staff.sub,
      action: 'message_owner',
      targetType: 'robot',
      targetId: robotId,
      target: `${personLabel(owner)}, owner of ${robot.name}`,
    });
    return { sent: true };
  }

  async signOut(id: string, adminId: string): Promise<{ signedOut: true }> {
    const person = await this.findPerson(id);
    await this.auth.revokeRefreshTokens(id);
    await this.live.accountChanged(id);
    await this.log.record({
      actorId: adminId,
      action: 'sign_out_user',
      targetType: 'user',
      targetId: id,
      target: personLabel(person),
    });
    return { signedOut: true };
  }

  private async findPerson(id: string) {
    const person = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, username: true, displayName: true, role: true, isActive: true },
    });
    if (!person || this.platformUser.isPlatformUser(id)) throw new NotFoundException('User not found');
    return person;
  }

  private async send(
    person: Awaited<ReturnType<PeopleService['findPerson']>>,
    staff: StaffActor,
    message: { title: string; body: string; actionUrl?: string },
  ) {
    assertMayModerate(staff.role, person.role);
    if (!person.isActive) throw new ConflictException('This account is switched off.');
    await this.notifications.publish({
      ...message,
      userId: person.id,
      kind: 'STAFF_MESSAGE',
      category: 'ROBOT',
      dedupeKey: `staff-message:${randomUUID()}`,
      email: false,
    });
  }
}
