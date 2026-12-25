import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, UseGuards, Query, Inject } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SessionsService } from './sessions.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '@botparty/shared';

@ApiTags('sessions')
@Controller('sessions')
export class SessionsController {
  constructor(
    @Inject(SessionsService) private readonly sessionsService: Pick<SessionsService, 'findByUser' | 'findDetailForRequester'>,
  ) {}

  @Get('my')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get my session history' })
  async getMySessions(@CurrentUser() user: Pick<JwtPayload, 'sub'>, @Query('limit') limit?: string) {
    return this.sessionsService.findByUser(user.sub, this.parseLimit(limit));
  }

  @Get('my/:sessionId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get detailed session replay data for the authenticated requester' })
  async getMySession(@CurrentUser() user: Pick<JwtPayload, 'sub'>, @Param('sessionId', ParseUUIDPipe) sessionId: string) {
    return this.sessionsService.findDetailForRequester(sessionId, user.sub);
  }

  private parseLimit(limit?: string) {
    if (limit === undefined) return 50;
    if (!/^\d+$/.test(limit)) {
      throw new BadRequestException('limit must be an integer between 1 and 200');
    }
    const parsed = Number(limit);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 200) {
      throw new BadRequestException('limit must be an integer between 1 and 200');
    }
    return parsed;
  }
}
