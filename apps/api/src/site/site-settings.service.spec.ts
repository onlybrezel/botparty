import type { SiteSettings } from '@botparty/shared';
import { siteSettingsSchema } from './site.schema';
import { SiteSettingsService } from './site-settings.service';

const SETTINGS: SiteSettings = { registrationOpen: false, guestChat: false, blockedWords: ['banana'], notice: null };

function setup(saved: unknown = null) {
  const prisma = {
    siteSetting: {
      findUnique: jest.fn().mockResolvedValue(saved && { key: 'site', value: saved }),
      upsert: jest.fn().mockResolvedValue({}),
    },
  };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  return { prisma, log, service: new SiteSettingsService(prisma, log) };
}

describe('SiteSettingsService', () => {
  it('is open for everyone until an admin changes it', async () => {
    const { service } = setup();
    await service.onModuleInit();
    expect(service.current).toEqual({ registrationOpen: true, guestChat: true, blockedWords: [], notice: null });
  });

  it('reads the saved settings after a restart', async () => {
    const { service } = setup(SETTINGS);
    await service.onModuleInit();
    expect(service.current).toEqual(SETTINGS);
    expect(service.publicSite()).toEqual({ registrationOpen: false, notice: null });
  });

  it('applies a change at once and logs it', async () => {
    const { service, prisma, log } = setup();
    await service.update(SETTINGS, 'admin-1');
    expect(service.current).toEqual(SETTINGS);
    expect(prisma.siteSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: SETTINGS } }));
    expect(log.record).toHaveBeenCalledWith({
      actorId: 'admin-1', action: 'update_settings',
      detail: 'New accounts stopped, Guests may not chat, Blocked words changed (1)',
    });
    await service.update(SETTINGS, 'admin-1');
    expect(log.record).toHaveBeenCalledTimes(1);
  });

  it('keeps the old settings when saving fails', async () => {
    const { service, prisma } = setup();
    prisma.siteSetting.upsert.mockRejectedValue(new Error('database gone'));
    await expect(service.update(SETTINGS, 'admin-1')).rejects.toThrow();
    expect(service.current.registrationOpen).toBe(true);
  });

  it('shows a notice until its end', async () => {
    const { service } = setup();
    const notice = { text: 'Maintenance', until: new Date(Date.now() + 60_000).toISOString() };
    await service.update({ ...SETTINGS, notice }, 'admin-1');
    expect(service.publicSite().notice).toEqual(notice);
    await service.update({ ...SETTINGS, notice: { ...notice, until: new Date(Date.now() - 1).toISOString() } }, 'admin-1');
    expect(service.publicSite().notice).toBeNull();
  });

  it('checks the settings', () => {
    const valid = (change: object) => siteSettingsSchema.safeParse({ ...SETTINGS, ...change }).success;
    expect(siteSettingsSchema.parse({ ...SETTINGS, blockedWords: [' Kiwi ', 'kiwi', 'fig'] }).blockedWords).toEqual(['kiwi', 'fig']);
    expect(valid({ notice: { text: 'a'.repeat(200), until: null } })).toBe(true);
    expect(valid({ notice: { text: 'a'.repeat(201), until: null } })).toBe(false);
    expect(valid({ notice: { text: ' ', until: null } })).toBe(false);
    expect(valid({ notice: { text: 'Hi', until: 'tomorrow' } })).toBe(false);
    for (const word of ['a', '??', 'a'.repeat(41)]) expect(valid({ blockedWords: [word] })).toBe(false);
    expect(valid({ blockedWords: Array.from({ length: 201 }, (_, index) => `word${index}`) })).toBe(false);
    expect(siteSettingsSchema.safeParse({ registrationOpen: true }).success).toBe(false);
  });
});
