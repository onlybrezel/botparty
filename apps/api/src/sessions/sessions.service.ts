import { Inject, Injectable, Logger, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RobotWebhookService } from '../robots/robot-webhook.service';
import { RecordingAdminService } from '../moderation/recording-admin.service';
import { AnalyticsService } from '../analytics/analytics.service';
type SessionsDatabase = {
  $transaction: PrismaService['$transaction'];
  session: Pick<PrismaService['session'], 'findFirst' | 'findMany' | 'findUnique' | 'update'>;
  user: Pick<PrismaService['user'], 'findUnique'>;
};

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: SessionsDatabase,
    @Inject(RobotWebhookService)
    private readonly robotWebhookService: Pick<
      RobotWebhookService,
      'emitSessionEnded' | 'emitSessionStarted'
    >,
    @Inject(RecordingAdminService)
    private readonly recordingAdminService: Pick<
      RecordingAdminService,
      'findReplayCandidatesForSession'
    >,
    @Inject(AnalyticsService) private readonly analytics: Pick<AnalyticsService, 'recordConsented'>,
  ) {}

  async create(robotId: string, userId: string, sessionId?: string) {
    const session = await this.prisma.$transaction(
      async (tx) => {
        const createdSession = await tx.session.create({
          data: { ...(sessionId === undefined ? {} : { id: sessionId }), robotId, userId },
        });

        await tx.robot.update({
          where: { id: robotId },
          data: { totalSessions: { increment: 1 } },
        });

        return createdSession;
      },
      { isolationLevel: 'Serializable' },
    );

    this.logger.log(`Session started: ${session.id} (robot: ${robotId}, user: ${userId})`);
    this.robotWebhookService.emitSessionStarted(session);
    this.analytics
      .recordConsented(userId, 'SESSION_START', robotId, { sessionId: session.id })
      .catch((err) => this.logger.warn(`analytics ingest failed: ${err?.message}`));
    return session;
  }

  async end(sessionId: string, stats?: { totalCommands: number; peakViewers: number }) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.status === 'ENDED') return session;

    const now = new Date();
    const durationMs = now.getTime() - session.startedAt.getTime();

    const ended = await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        status: 'ENDED',
        endedAt: now,
        durationMs,
        ...stats,
      },
    });
    this.analytics
      .recordConsented(ended.userId, 'SESSION_END', ended.robotId, {
        sessionId: ended.id,
        durationMs: ended.durationMs,
      })
      .catch((err) => this.logger.warn(`analytics ingest failed: ${err?.message}`));
    this.robotWebhookService.emitSessionEnded(ended);
    return ended;
  }

  async findByUser(userId: string, limit = 50) {
    return this.prisma.session.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: Math.min(limit, 200),
      include: {
        robot: {
          select: { id: true, name: true, slug: true, thumbnailUrl: true },
        },
        _count: { select: { recordings: true } },
      },
    });
  }

  async findDetailForRequester(sessionId: string, requesterId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        robot: {
          select: {
            id: true,
            name: true,
            slug: true,
            thumbnailUrl: true,
            ownerId: true,
            owner: {
              select: {
                id: true,
                username: true,
                displayName: true,
              },
            },
          },
        },
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    });

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    const requester = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { id: true, role: true },
    });
    if (!requester) {
      throw new ForbiddenException('Authentication is required to view this session');
    }

    const isStaff = requester.role === 'ADMIN' || requester.role === 'MOD';
    const canView =
      isStaff || session.userId === requesterId || session.robot.ownerId === requesterId;
    if (!canView) {
      throw new NotFoundException('Session not found');
    }

    const replayCandidates = await this.recordingAdminService.findReplayCandidatesForSession({
      sessionId: session.id,
    });

    return {
      id: session.id,
      status: session.status,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      durationMs: session.durationMs,
      peakViewers: session.peakViewers,
      totalCommands: session.totalCommands,
      metadata: session.metadata,
      robot: {
        id: session.robot.id,
        name: session.robot.name,
        slug: session.robot.slug,
        thumbnailUrl: session.robot.thumbnailUrl,
        owner: session.robot.owner,
      },
      user: session.user,
      replayCandidates,
    };
  }

  async findActiveForTurnRecovery(robotId: string) {
    return this.prisma.session.findFirst({
      where: { robotId, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
    });
  }
}
