import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CsrfOriginGuard } from '../auth/guards/csrf-origin.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { JobsModule } from '../jobs/jobs.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { RobotsModule } from '../robots/robots.module';
import { SessionsModule } from '../sessions/sessions.module';
import { QueueModule } from '../queue/queue.module';
import { ArenaModule } from '../arena/arena.module';
import { LivekitModule } from '../livekit/livekit.module';
import { GatewayModule } from '../gateway/gateway.module';
import { HealthModule } from '../health/health.module';
import { ControlsModule } from '../controls/controls.module';
import { ModerationModule } from '../moderation/moderation.module';
import { StaffLogModule } from '../moderation/staff-log.service';
import { SiteModule } from '../site/site.module';
import { RobotRoomModule } from '../room/robot-room.module';
import { MailModule } from '../mail/mail.module';
import { MaintenanceModule } from '../maintenance/maintenance.module';
import { WalletModule } from '../wallet/wallet.module';
import { BillingModule } from '../billing/billing.module';
import { EarningsModule } from '../earnings/earnings.module';
import { validateEnvironment } from '../common/environment';
import { FeatureFlagsModule } from '../common/feature-flags.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { HttpMetricsInterceptor } from '../common/http-metrics.interceptor';
import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from '../common/redis-throttler.storage';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate: validateEnvironment,
    }),
    FeatureFlagsModule,
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [ConfigService, RedisService],
      useFactory: (config: ConfigService, redis: RedisService) => ({
        storage: new RedisThrottlerStorage(redis),
        throttlers: [
          {
            ttl: Number(config.get<string>('THROTTLE_TTL') ?? '60000'),
            limit: Number(config.get<string>('THROTTLE_LIMIT') ?? '100'),
          },
        ],
      }),
    }),
    PrismaModule,
    RedisModule,
    MailModule,
    NotificationsModule,
    StaffLogModule,
    SiteModule,
    AnalyticsModule,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.getOrThrow<string>('REDIS_HOST'),
          port: Number(config.getOrThrow<string>('REDIS_PORT')),
          password: config.get<string>('REDIS_PASSWORD') || undefined,
          maxRetriesPerRequest: null,
        },
      }),
    }),
    JobsModule,
    AuthModule,
    UsersModule,
    RobotsModule,
    SessionsModule,
    QueueModule,
    LivekitModule,
    ArenaModule,
    GatewayModule,
    HealthModule,
    ControlsModule,
    ModerationModule,
    RobotRoomModule,
    MaintenanceModule,
    WalletModule,
    BillingModule,
    EarningsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfOriginGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: HttpMetricsInterceptor,
    },
  ],
})
export class AppModule {}
