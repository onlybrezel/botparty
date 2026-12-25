import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { PublicSite, SiteSettings } from '@botparty/shared';
import { PrismaService } from '../prisma/prisma.service';
import { StaffLogService } from '../moderation/staff-log.service';
import { siteSettingsSchema } from './site.schema';

const KEY = 'site';

const DEFAULT_SETTINGS: SiteSettings = {
  registrationOpen: true,
  guestChat: true,
  blockedWords: [],
  notice: null,
};

/** Settings that admins change on the website. Kept in memory: every chat message needs them. */
@Injectable()
export class SiteSettingsService implements OnModuleInit {
  private readonly logger = new Logger(SiteSettingsService.name);
  private settings = DEFAULT_SETTINGS;

  constructor(
    @Inject(PrismaService)
    private readonly prisma: { siteSetting: Pick<PrismaService['siteSetting'], 'findUnique' | 'upsert'> },
    @Inject(StaffLogService) private readonly log: Pick<StaffLogService, 'record'>,
  ) {}

  async onModuleInit() {
    const saved = await this.prisma.siteSetting.findUnique({ where: { key: KEY } });
    if (!saved) return;
    const parsed = siteSettingsSchema.safeParse(saved.value);
    if (parsed.success) this.settings = parsed.data;
    else this.logger.error(`Saved site settings are not valid, using the defaults: ${parsed.error.message}`);
  }

  get current(): Readonly<SiteSettings> {
    return this.settings;
  }

  publicSite(): PublicSite {
    const { registrationOpen, notice } = this.settings;
    const over = notice?.until && Date.parse(notice.until) <= Date.now();
    return { registrationOpen, notice: over ? null : notice };
  }

  async update(next: SiteSettings, adminId: string): Promise<SiteSettings> {
    await this.prisma.siteSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: next },
      update: { value: next },
    });
    const previous = this.settings;
    this.settings = next;
    const detail = describeChanges(previous, next);
    if (detail) await this.log.record({ actorId: adminId, action: 'update_settings', detail });
    return next;
  }
}

function describeChanges(previous: SiteSettings, next: SiteSettings): string {
  const changes: string[] = [];
  if (previous.registrationOpen !== next.registrationOpen) {
    changes.push(next.registrationOpen ? 'New accounts allowed' : 'New accounts stopped');
  }
  if (previous.guestChat !== next.guestChat) {
    changes.push(next.guestChat ? 'Guests may chat' : 'Guests may not chat');
  }
  if (previous.blockedWords.join('\n') !== next.blockedWords.join('\n')) {
    changes.push(`Blocked words changed (${next.blockedWords.length})`);
  }
  if (previous.notice?.text !== next.notice?.text || previous.notice?.until !== next.notice?.until) {
    changes.push(next.notice ? 'Notice changed' : 'Notice removed');
  }
  return changes.join(', ');
}
