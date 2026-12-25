import { Module } from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { ModerationAuditService } from './moderation-audit.service';
import { ModerationOverviewService } from './moderation-overview.service';
import { ChatRemovalService } from './chat-removal.service';
import { ModerationController } from './moderation.controller';
import { RecordingAdminService } from './recording-admin.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { LivekitModule } from '../livekit/livekit.module';
import { RobotsModule } from '../robots/robots.module';

@Module({
  imports: [PrismaModule, RedisModule, LivekitModule, RobotsModule],
  controllers: [ModerationController, ReportsController],
  providers: [
    ModerationService,
    ModerationAuditService,
    ModerationOverviewService,
    RecordingAdminService,
    ReportsService,
    ChatRemovalService,
  ],
  exports: [
    ModerationService,
    ModerationAuditService,
    ModerationOverviewService,
    RecordingAdminService,
  ],
})
export class ModerationModule {}
