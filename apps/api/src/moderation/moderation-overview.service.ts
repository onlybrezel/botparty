import { ForbiddenException, Injectable, StreamableFile } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RecordingAdminService } from './recording-admin.service';
import { RobotsService } from '../robots/robots.service';
import { normalizePublicRobotStatus } from '../robots/robot-public-state';
import type { RobotActionPayload } from '../robots/robots.types';
import { isStaffRole } from '../common/robot-access';
import { StaffLogService } from './staff-log.service';

@Injectable()
export class ModerationOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly robotsService: RobotsService,
    private readonly recordingAdmin: RecordingAdminService,
    private readonly log: StaffLogService,
  ) {}

  async getAdminOverview() {
    const [activeRestrictions, robots] = await Promise.all([
      this.prisma.robotModerationEntry.findMany({
        where: { isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        orderBy: { createdAt: 'desc' },
        take: 150,
        select: {
          id: true,
          action: true,
          reason: true,
          expiresAt: true,
          robot: { select: { id: true, name: true } },
          user: { select: { id: true, username: true, displayName: true } },
        },
      }),
      this.prisma.robot.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          status: true,
          lastOnlineAt: true,
          visibility: true,
          accessMode: true,
          takenOffline: true,
          owner: { select: { username: true, displayName: true } },
        },
      }),
    ]);

    return {
      activeRestrictions,
      robots: robots.map(({ lastOnlineAt, ...robot }) => ({
        ...robot,
        status: normalizePublicRobotStatus(robot.status, lastOnlineAt),
      })),
    };
  }

  /** Staff hide and disconnect a robot, or allow it again. */
  async setRobotTakenOffline(robotId: string, takenOffline: boolean, requesterId: string) {
    const robot = await this.robotsService.setTakenOffline(robotId, takenOffline);
    await this.log.record({
      actorId: requesterId,
      action: takenOffline ? 'take_robot_offline' : 'allow_robot_again',
      targetType: 'robot',
      targetId: robotId,
      target: robot.name,
    });
    return robot;
  }

  async enqueueStaffRobotAction(
    robotId: string,
    requesterId: string,
    payload: RobotActionPayload,
  ) {
    const requester = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { role: true },
    });
    if (!requester || !isStaffRole(requester.role)) {
      throw new ForbiddenException('Access denied');
    }
    return this.robotsService.enqueueActionByStaff(robotId, requesterId, payload);
  }

  async getAdminRobotRecordingStatus(robotId: string, requesterId: string) {
    return this.recordingAdmin.getAdminRobotRecordingStatus(robotId, requesterId);
  }

  async startAdminRobotRecording(robotId: string, requesterId: string) {
    return this.recordingAdmin.startAdminRobotRecording(robotId, requesterId);
  }

  async stopAdminRobotRecording(robotId: string, requesterId: string) {
    return this.recordingAdmin.stopAdminRobotRecording(robotId, requesterId);
  }

  async listAdminRecordings(requesterId: string) {
    return this.recordingAdmin.listAdminRecordings(requesterId);
  }

  async streamAdminRecording(fileName: string, requesterId: string): Promise<StreamableFile> {
    return this.recordingAdmin.streamAdminRecording(fileName, requesterId);
  }

  async streamSignedAdminRecording(
    fileName: string,
    expires: string | undefined,
    signature: string | undefined,
  ): Promise<StreamableFile> {
    return this.recordingAdmin.streamSignedAdminRecording(fileName, expires, signature);
  }
}
