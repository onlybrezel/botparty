import { Controller, Post, Param, UseGuards, Query, ForbiddenException, Inject, Ip, NotFoundException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { LivekitService } from './livekit.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { RobotsService } from '../robots/robots.service';
import type { GuestAccess } from '../robots/robots.types';
import { LiveRobots } from '../gateway/live-robots';
import type { JwtPayload } from '@botparty/shared';
import { randomUUID } from 'crypto';

@ApiTags('livekit')
@Controller('livekit')
export class LivekitController {
  constructor(
    @Inject(LivekitService)
    private readonly livekitService: Pick<LivekitService, 'generateRobotToken' | 'generateViewerToken' | 'getLivekitUrl'>,
    @Inject(RobotsService)
    private readonly robotsService: Pick<
      RobotsService,
      'findById' | 'resolveGuestActorId' | 'resolveRoomAccessActorId' | 'validateRoomAccess'
    >,
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'getRestriction'>,
  ) {}

  @Post('token/viewer/:robotId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get LiveKit viewer token' })
  async getViewerToken(
    @Param('robotId') robotId: string,
    @CurrentUser() user: JwtPayload,
    @Query('roomAccessToken') roomAccessToken?: string,
  ) {
    const robot = await this.robotsService.findById(robotId);
    const allowed = await this.robotsService.validateRoomAccess({
      robotId,
      actorId: user.sub,
      roomAccessToken,
    });
    if (!allowed) {
      if (robot.visibility === 'PRIVATE') {
        throw new NotFoundException('Robot not found');
      }
      throw new ForbiddenException('Room access verification required');
    }
    const access = this.readVideoAccess(robot.metadata);
    if (access.video === 'DISABLED' && robot.ownerId !== user.sub) {
      throw new ForbiddenException('Video is disabled for this robot');
    }
    await this.assertNotBanned(robotId, user.sub);

    const token = await this.livekitService.generateViewerToken(
      robotId,
      user.sub,
      user.username,
    );
    return {
      token,
      livekitUrl: this.livekitService.getLivekitUrl(),
    };
  }

  @Post('token/viewer-public/:robotId')
  @Public()
  @ApiOperation({ summary: 'Get guest LiveKit viewer token (ACL-aware)' })
  async getPublicViewerToken(
    @Param('robotId') robotId: string,
    @Ip() ip: string,
    @Query('guestSessionId') guestSessionId?: string,
    @Query('roomAccessToken') roomAccessToken?: string,
  ) {
    const robot = await this.robotsService.findById(robotId);
    if (robot.visibility === 'PRIVATE') {
      throw new NotFoundException('Robot not found');
    }

    const access = this.readVideoAccess(robot.metadata);
    if (access.video !== 'ALL') {
      throw new ForbiddenException('Guest video access is disabled');
    }

    const grantedActorId = await this.robotsService.resolveRoomAccessActorId(robotId, roomAccessToken);
    const guestActorId = grantedActorId
      ?? this.robotsService.resolveGuestActorId(guestSessionId)
      ?? `guest:${randomUUID()}`;
    const allowed = await this.robotsService.validateRoomAccess({
      robotId,
      actorId: guestActorId,
      roomAccessToken,
    });
    if (!allowed) throw new ForbiddenException('Room access verification required');
    await this.assertNotBanned(robotId, guestActorId, ip.replace(/^::ffff:/i, ''));

    const guestId = guestActorId.replace(/^guest:/, 'guest-');
    const token = await this.livekitService.generateViewerToken(
      robotId,
      guestId,
      'Guest',
    );

    return {
      token,
      livekitUrl: this.livekitService.getLivekitUrl(),
    };
  }

  private async assertNotBanned(robotId: string, userId: string, ip?: string) {
    if ((await this.live.getRestriction(robotId, userId, ip))?.action === 'BAN') {
      throw new ForbiddenException('You are banned from this robot');
    }
  }

  private readVideoAccess(metadata: unknown): { video: GuestAccess } {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return { video: 'AUTHENTICATED' };
    }

    const accessRaw = (metadata as Record<string, unknown>)['access'];
    if (!accessRaw || typeof accessRaw !== 'object' || Array.isArray(accessRaw)) {
      return { video: 'AUTHENTICATED' };
    }

    const video = (accessRaw as Record<string, unknown>)['video'];
    if (video === 'ALL' || video === 'AUTHENTICATED' || video === 'DISABLED') {
      return { video };
    }

    return { video: 'AUTHENTICATED' };
  }

  @Post('token/robot/:robotId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get LiveKit robot publisher token' })
  async getRobotToken(
    @Param('robotId') robotId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    const robot = await this.robotsService.findById(robotId);

    if (!robot || robot.ownerId !== user.sub) throw new NotFoundException('Robot not found');

    const token = await this.livekitService.generateRobotToken(robot.id, robot.name);
    return {
      token,
      livekitUrl: this.livekitService.getLivekitUrl(),
    };
  }
}
