import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  Query,
  StreamableFile,
  Delete,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { FeatureFlagsService } from '../common/feature-flags.service';
import { ModerationService } from './moderation.service';
import { ChatRemovalService } from './chat-removal.service';
import { ModerateUserDto, RemoveChatDto } from './moderation.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ModerationActionType, Role } from '@botparty/shared';
import { EnqueueActionDto } from '../robots/robots.dto';

@ApiTags('moderation')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('moderation')
export class ModerationController {
  constructor(
    private readonly moderationService: ModerationService,
    private readonly features: FeatureFlagsService,
    private readonly chatRemoval: ChatRemovalService,
  ) {}

  @Post('robot/:robotId')
  @ApiOperation({ summary: 'Apply a moderation action (timeout / kick / ban / unban)' })
  moderate(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @Body() dto: ModerateUserDto,
    @CurrentUser('sub') moderatorId: string,
  ) {
    return this.moderationService.moderate(robotId, dto, moderatorId);
  }

  @Delete('robot/:robotId/users/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Lift a timeout or ban (owner / staff)' })
  async liftRestriction(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @Param('userId') targetUserId: string,
    @CurrentUser('sub') moderatorId: string,
  ) {
    await this.moderationService.moderate(
      robotId,
      { targetUserId, action: ModerationActionType.UNBAN },
      moderatorId,
    );
  }

  @Post('chat/remove')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Remove the chat messages of a person, in one room or in all (staff only)' })
  removeChat(@Body() dto: RemoveChatDto, @CurrentUser('sub') staffId: string) {
    return this.chatRemoval.remove(dto, staffId);
  }

  @Post('robots/:id/offline')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Take a robot offline: disconnect and hide it (staff only)' })
  takeRobotOffline(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('sub') staffId: string) {
    return this.moderationService.setRobotTakenOffline(id, true, staffId);
  }

  @Post('robots/:id/online')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Allow a robot again that was taken offline (staff only)' })
  allowRobotAgain(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('sub') staffId: string) {
    return this.moderationService.setRobotTakenOffline(id, false, staffId);
  }

  @Get('admin/overview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Get moderation overview for admin/mod dashboard' })
  getAdminOverview() {
    return this.moderationService.getAdminOverview();
  }

  @Post('admin/robot/:robotId/actions')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Queue a remote robot action from the staff dashboard' })
  enqueueStaffRobotAction(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @CurrentUser('sub') requesterId: string,
    @Body() body: EnqueueActionDto,
  ) {
    return this.moderationService.enqueueStaffRobotAction(robotId, requesterId, {
      type: body.type,
      durationSec: body.durationSec,
    });
  }

  @Get('admin/robot/:robotId/recording')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get LiveKit recording status for a robot room (admin only)' })
  getAdminRobotRecordingStatus(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @CurrentUser('sub') requesterId: string,
  ) {
    return this.moderationService.getAdminRobotRecordingStatus(robotId, requesterId);
  }

  @Post('admin/robot/:robotId/recording/start')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Start LiveKit recording for a robot room (admin only)' })
  startAdminRobotRecording(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @CurrentUser('sub') requesterId: string,
  ) {
    this.features.assertEnabled('RECORDING');
    return this.moderationService.startAdminRobotRecording(robotId, requesterId);
  }

  @Post('admin/robot/:robotId/recording/stop')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Stop LiveKit recording for a robot room (admin only)' })
  stopAdminRobotRecording(
    @Param('robotId', ParseUUIDPipe) robotId: string,
    @CurrentUser('sub') requesterId: string,
  ) {
    return this.moderationService.stopAdminRobotRecording(robotId, requesterId);
  }

  @Get('admin/recordings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'List available recording files (admin only)' })
  listAdminRecordings(@CurrentUser('sub') requesterId: string) {
    return this.moderationService.listAdminRecordings(requesterId);
  }

  @Get('admin/recordings/:fileName')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Stream a recording file (admin only)' })
  async streamAdminRecording(
    @Param('fileName') fileName: string,
    @CurrentUser('sub') requesterId: string,
  ): Promise<StreamableFile> {
    return this.moderationService.streamAdminRecording(fileName, requesterId);
  }

  @Get('admin/recordings/:fileName/signed')
  @ApiOperation({ summary: 'Stream a recording file via short-lived signed URL' })
  async streamSignedAdminRecording(
    @Param('fileName') fileName: string,
    @Query('expires') expires?: string,
    @Query('signature') signature?: string,
  ): Promise<StreamableFile> {
    return this.moderationService.streamSignedAdminRecording(fileName, expires, signature);
  }

  @Get('admin/profanity-overview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Get profanity counters and events across all robots for staff' })
  getAdminProfanityOverview(@CurrentUser('sub') requesterId: string) {
    return this.moderationService.getGlobalProfanityOverview(requesterId);
  }
}
