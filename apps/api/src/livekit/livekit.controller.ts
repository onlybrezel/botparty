import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Ip,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiExcludeEndpoint } from '@nestjs/swagger';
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
    private readonly livekitService: Pick<
      LivekitService,
      'generateRobotToken' | 'generateViewerToken' | 'getLivekitUrl' | 'mayJoin'
    >,
    @Inject(RobotsService)
    private readonly robotsService: Pick<
      RobotsService,
      'findById' | 'resolveGuestActorId' | 'resolveRoomAccessActorId' | 'validateRoomAccess'
    >,
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'getRestriction'>,
  ) {}

  /** nginx asks before it passes a connection on to the video server. */
  @Get('admit')
  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @HttpCode(HttpStatus.NO_CONTENT)
  async admit(
    @Headers('x-original-uri') uri = '',
    @Headers('authorization') authorization = '',
  ) {
    const query = new URLSearchParams(uri.split('?').slice(1).join('?'));
    const tokens = [...query.getAll('access_token'), authorization.replace(/^Bearer /i, '')].filter(Boolean);
    const answers = await Promise.all(tokens.map((token) => this.livekitService.mayJoin(token)));
    if (answers.length === 0 || answers.includes(false)) throw new ForbiddenException();
  }

  @Post('token/viewer/:robotId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get LiveKit viewer token' })
  async getViewerToken(
    @Param('robotId') robotId: string,
    @CurrentUser() user: JwtPayload,
    @Query('roomAccessToken') roomAccessToken?: string,
  ) {
    const askedAt = Date.now();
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
      askedAt,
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
    const askedAt = Date.now();
    const robot = await this.robotsService.findById(robotId);
    if (robot.visibility === 'PRIVATE') {
      throw new NotFoundException('Robot not found');
    }

    const access = this.readVideoAccess(robot.metadata);
    if (access.video !== 'ALL') {
      throw new ForbiddenException('Guest video access is disabled');
    }

    // The same order as when joining the room, so that a ban reaches the video too.
    const guestActorId = this.robotsService.resolveGuestActorId(guestSessionId)
      ?? await this.robotsService.resolveRoomAccessActorId(robotId, roomAccessToken)
      ?? `guest:${randomUUID()}`;
    const allowed = await this.robotsService.validateRoomAccess({
      robotId,
      actorId: guestActorId,
      roomAccessToken,
    });
    if (!allowed) throw new ForbiddenException('Room access verification required');
    await this.assertNotBanned(robotId, guestActorId, ip.replace(/^::ffff:/i, ''));

    const token = await this.livekitService.generateViewerToken(
      robotId,
      guestActorId,
      'Guest',
      askedAt,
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
