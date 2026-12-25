import { Module } from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { ModerationAuditService } from './moderation-audit.service';
import { ModerationOverviewService } from './moderation-overview.service';
import { ModerationSummaryService } from './moderation-summary.service';
import { PeopleService } from './people.service';
import { StaffChatService } from './staff-chat.service';
import { StaffController } from './staff.controller';
import { ModerationController } from './moderation.controller';
import { RecordingAdminService } from './recording-admin.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { LivekitModule } from '../livekit/livekit.module';
import { RobotsModule } from '../robots/robots.module';
import { AuthModule } from '../auth/auth.module';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [PrismaModule, RedisModule, LivekitModule, RobotsModule, AuthModule, WalletModule],
  controllers: [ModerationController, StaffController, ReportsController],
  providers: [
    ModerationService,
    ModerationAuditService,
    ModerationOverviewService,
    RecordingAdminService,
    ReportsService,
    StaffChatService,
    PeopleService,
    ModerationSummaryService,
  ],
  exports: [
    ModerationService,
    ModerationAuditService,
    ModerationOverviewService,
    RecordingAdminService,
  ],
})
export class ModerationModule {}
