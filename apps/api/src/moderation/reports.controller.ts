import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Role,
  createReportSchema,
  reportStatusSchema,
  updateReportSchema,
  type CreateReportInput,
} from '@botparty/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post('reports')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Report a robot or a person to the moderators' })
  create(
    @CurrentUser('sub') reporterId: string,
    @Body(new ZodValidationPipe(createReportSchema)) body: CreateReportInput,
  ) {
    return this.reports.create(reporterId, body);
  }

  @Get('moderation/reports')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'List reports, newest first (staff only)' })
  list(
    @Query('status', new ZodValidationPipe(reportStatusSchema.default('OPEN')))
    status: 'OPEN' | 'RESOLVED',
  ) {
    return this.reports.list(status);
  }

  @Patch('moderation/reports/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MOD)
  @ApiOperation({ summary: 'Close a report or open it again (staff only)' })
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('sub') staffId: string,
    @Body(new ZodValidationPipe(updateReportSchema)) body: { status: 'OPEN' | 'RESOLVED' },
  ) {
    return this.reports.setStatus(id, body.status, staffId);
  }
}
