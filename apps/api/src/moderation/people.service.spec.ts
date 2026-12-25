import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PeopleService } from './people.service';

const MOD = { sub: 'mod-1', role: 'MOD' };
const ADMIN = { sub: 'admin-1', role: 'ADMIN' };
const AT = new Date('2026-12-01T10:00:00.000Z');

function setup(overrides: Record<string, unknown> = {}) {
  const person = {
    id: 'user-1', username: 'eve', displayName: 'Eve', role: 'USER', isActive: true, createdAt: AT, lastLoginAt: null,
    email: 'eve@example.test', emailVerified: true, robots: [], ...overrides,
  };
  const prisma = {
    chatMessage: { count: jest.fn().mockResolvedValue(4) },
    report: { findMany: jest.fn().mockResolvedValue([]) },
    robot: { findUnique: jest.fn().mockResolvedValue({ name: 'Rover', ownerId: 'user-1' }) },
    robotModerationEntry: { findMany: jest.fn().mockResolvedValue([]) },
    session: { count: jest.fn().mockResolvedValue(2) },
    user: { findUnique: jest.fn().mockResolvedValue(person) },
  };
  const notifications = { publish: jest.fn().mockResolvedValue({ id: 'n-1' }) };
  const auth = { revokeRefreshTokens: jest.fn().mockResolvedValue(undefined) };
  const live = { accountChanged: jest.fn().mockResolvedValue(undefined) };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PeopleService(
    prisma, { isPlatformUser: (id) => id === 'platform' }, notifications, auth, live, log,
  );
  return { service, prisma, notifications, auth, live, log };
}

describe('PeopleService', () => {
  it('shows the email address only to admins', async () => {
    const { service } = setup();
    await expect(service.details('user-1', MOD)).resolves.toMatchObject({ email: null, turns: 2, messages: 4 });
    await expect(service.details('user-1', ADMIN)).resolves.toMatchObject({ email: 'eve@example.test' });
  });

  it('knows which bans and timeouts are still in force', async () => {
    const { service, prisma } = setup();
    const entry = {
      id: 'e', action: 'TIMEOUT', reason: null, createdAt: AT, isActive: true, moderator: null,
      user: { id: 'user-1', username: 'eve', displayName: null },
      robot: { id: 'r', name: 'Rover', slug: 'rover', owner: { username: 'olga' } },
    };
    prisma.robotModerationEntry.findMany.mockResolvedValue([
      { ...entry, expiresAt: null },
      { ...entry, expiresAt: new Date(Date.now() - 1000) },
      { ...entry, expiresAt: new Date(Date.now() + 60_000), isActive: false },
    ]);
    const { restrictions } = await service.details('user-1', MOD);
    expect(restrictions.map(({ active }) => active)).toEqual([true, false, false]);
  });

  it('sends a message as a notification without email and logs it without the text', async () => {
    const { service, notifications, log } = setup();
    await expect(service.messagePerson('user-1', 'Please stop', MOD)).resolves.toEqual({ sent: true });
    await service.messagePerson('user-1', 'Please stop', MOD);
    expect(notifications.publish).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', kind: 'STAFF_MESSAGE', title: 'Message from the moderators', body: 'Please stop', email: false,
    }));
    const keys = notifications.publish.mock.calls.map(([input]) => (input as { dedupeKey: string }).dedupeKey);
    expect(new Set(keys).size).toBe(2);
    expect(log.record).toHaveBeenCalledWith({
      actorId: 'mod-1', action: 'message_person', targetType: 'user', targetId: 'user-1', target: 'Eve (eve)',
    });
  });

  it('writes to the owner of a robot', async () => {
    const { service, notifications } = setup();
    await service.messageOwner('robot-1', 'Check the brakes', MOD);
    expect(notifications.publish).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', title: 'Message from the moderators about Rover', actionUrl: '/dashboard?robot=robot-1',
    }));
  });

  it('does not let moderators write to admins, directly or as robot owners', async () => {
    const { service, notifications } = setup({ role: 'ADMIN' });
    await expect(service.messagePerson('user-1', 'Hi', MOD)).rejects.toThrow(ForbiddenException);
    await expect(service.messageOwner('robot-1', 'Hi', MOD)).rejects.toThrow(ForbiddenException);
    expect(notifications.publish).not.toHaveBeenCalled();
    await expect(service.messagePerson('user-1', 'Hi', ADMIN)).resolves.toEqual({ sent: true });
  });

  it('refuses accounts that cannot read it', async () => {
    await expect(setup({ isActive: false }).service.messagePerson('user-1', 'Hi', MOD)).rejects.toThrow(ConflictException);
    await expect(setup().service.messagePerson('platform', 'Hi', MOD)).rejects.toThrow(NotFoundException);
    await expect(setup().service.details('platform', ADMIN)).rejects.toThrow(NotFoundException);
  });

  it('signs a person out everywhere, open pages included', async () => {
    const { service, auth, live, log } = setup();
    await expect(service.signOut('user-1', 'admin-1')).resolves.toEqual({ signedOut: true });
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('user-1');
    expect(live.accountChanged).toHaveBeenCalledWith('user-1');
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'sign_out_user' }));
  });
});
