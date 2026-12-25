import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role, type JwtPayload } from '@botparty/shared';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ModerationSummaryService } from './moderation-summary.service';
import { PeopleService } from './people.service';
import { StaffChatService } from './staff-chat.service';
import { StaffLogService } from './staff-log.service';

const empty = (value: unknown) => (value === '' ? undefined : value);
const chatFilterSchema = z.object({
  robotId: z.preprocess(empty, z.string().uuid().optional()),
  userId: z.preprocess(empty, z.string().uuid().optional()),
  q: z.string().trim().max(100).optional(),
  before: z.string().max(80).optional(),
});
type ChatFilter = z.infer<typeof chatFilterSchema>;

const staffMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Enter a message.')
    .max(500, 'A message can have at most 500 characters.'),
});

@ApiTags('moderation')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.MOD)
@Controller('moderation')
export class StaffController {
  constructor(
    private readonly summary: ModerationSummaryService,
    private readonly chat: StaffChatService,
    private readonly people: PeopleService,
    private readonly log: StaffLogService,
  ) {}

  @Get('admin/summary')
  @ApiOperation({ summary: 'Live rooms and figures of the site (staff only)' })
  getSummary() {
    return this.summary.get();
  }

  @Get('chat')
  @ApiQuery({ name: 'robotId', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'before', required: false })
  @ApiOperation({ summary: 'Chat of all robots that are not private, newest first (staff only)' })
  listChat(@Query(new ZodValidationPipe(chatFilterSchema)) filter: ChatFilter) {
    return this.chat.list(filter);
  }

  @Delete('chat/:messageId')
  @ApiOperation({ summary: 'Remove one chat message (staff only)' })
  removeMessage(@Param('messageId', ParseUUIDPipe) id: string, @CurrentUser() staff: JwtPayload) {
    return this.chat.removeMessage(id, staff);
  }

  @Get('people/:id')
  @ApiOperation({ summary: 'Everything staff need to know about a person (staff only)' })
  getPerson(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() staff: JwtPayload) {
    return this.people.details(id, staff);
  }

  @Post('people/:id/message')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a person a message on the website (staff only)' })
  messagePerson(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() staff: JwtPayload,
    @Body(new ZodValidationPipe(staffMessageSchema)) { text }: { text: string },
  ) {
    return this.people.messagePerson(id, text, staff);
  }

  @Post('robots/:id/message')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send the owner of a robot a message on the website (staff only)' })
  messageOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() staff: JwtPayload,
    @Body(new ZodValidationPipe(staffMessageSchema)) { text }: { text: string },
  ) {
    return this.people.messageOwner(id, text, staff);
  }

  @Post('people/:id/sign-out')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign a person out on all devices (admin only)' })
  signOut(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('sub') adminId: string) {
    return this.people.signOut(id, adminId);
  }

  @Get('log')
  @ApiQuery({ name: 'before', required: false })
  @ApiOperation({ summary: 'What moderators and admins did, newest first (staff only)' })
  getLog(@Query('before', new ZodValidationPipe(z.string().max(80).optional())) before?: string) {
    return this.log.list(before);
  }
}
