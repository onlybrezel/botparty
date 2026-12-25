import { Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseEnumPipe, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload, RoomAction } from '@botparty/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RobotRoomService } from './robot-room.service';

const ROOM_ACTIONS: { [Action in RoomAction]: Action } = {
  'end-turn': 'end-turn',
  'clear-line': 'clear-line',
  stop: 'stop',
  'release-stop': 'release-stop',
};

@ApiTags('robots')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('robots')
export class RobotRoomController {
  constructor(private readonly room: RobotRoomService) {}

  @Post(':id/room/:action')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiParam({ name: 'action', enum: ROOM_ACTIONS })
  @ApiOperation({ summary: 'End the turn, clear the line, stop the robot or release the stop (owner / staff)' })
  act(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action', new ParseEnumPipe(ROOM_ACTIONS)) action: RoomAction,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.room.act(id, action, user);
  }

  @Get(':id/activity')
  @ApiOperation({ summary: 'Who drives, waits and drove a robot (owner / staff)' })
  getActivity(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: JwtPayload) {
    return this.room.activity(id, user);
  }

  @Delete(':id/line/:userId')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Take a person out of the line (owner / staff)' })
  removeFromLine(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.room.removeFromLine(id, userId, user);
  }
}
