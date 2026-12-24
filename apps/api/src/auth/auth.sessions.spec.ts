import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

jest.mock('argon2', () => ({
  hash: jest.fn((password: string) => Promise.resolve(`hash:${password}`)),
  verify: jest.fn((stored: string, password: string) => Promise.resolve(stored === `hash:${password}`)),
}));

const config: Record<string, string> = {
  JWT_SECRET: 'access-secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_EXPIRES_IN: '7d',
  REQUIRE_EMAIL_VERIFICATION: 'true',
};

/** Real tokens, with the database and Redis kept in memory. */
function setup() {
  const user = {
    id: 'user-1',
    username: 'pilot',
    email: 'pilot@example.com',
    passwordHash: 'hash:old-password',
    displayName: null,
    avatarUrl: null,
    role: 'USER',
    isActive: true,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date('2026-12-01T10:00:00Z'),
  };
  const store = new Map<string, string>();
  const read = () => Promise.resolve({ ...user });
  const findUnique: jest.Mock = jest.fn(read);
  const update: jest.Mock = jest.fn(({ data }: { data: Record<string, unknown> }) => {
    const { tokenVersion, ...rest } = data;
    Object.assign(user, rest);
    if (tokenVersion) user.tokenVersion += 1;
    return read();
  });
  const prisma = {
    user: {
      create: jest.fn(),
      delete: jest.fn(),
      findFirst: jest.fn(),
      findUnique,
      update,
    },
  };
  const redis = {
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    set: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    },
    del: (...keys: string[]) => {
      keys.forEach((key) => store.delete(key));
      return Promise.resolve(keys.length);
    },
    incr: () => Promise.resolve(1),
    expire: () => Promise.resolve(1),
    eval: (_script: string, _keys: number, ...args: string[]) => {
      const [current = '', previous = '', oldHash = '', newHash = ''] = args;
      if (store.get(current) !== oldHash) return Promise.resolve(0);
      store.set(previous, oldHash);
      store.set(current, newHash);
      return Promise.resolve(1);
    },
  };
  const verificationLinks: string[] = [];
  const resetLinks: string[] = [];
  const mail = {
    isEnabled: () => true,
    sendAccountLockoutNoticeEmail: () => Promise.resolve(),
    sendEmailVerification: (_to: string, token: string) => {
      verificationLinks.push(token);
      return Promise.resolve();
    },
    sendPasswordResetEmail: (_to: string, token: string) => {
      resetLinks.push(token);
      return Promise.resolve();
    },
  };
  const service = new AuthService(
    prisma,
    new JwtService({ secret: 'access-secret', signOptions: { expiresIn: '15m' } }),
    { get: (key) => config[key], getOrThrow: (key) => config[key] ?? '' },
    redis,
    mail,
  );
  const signIn = (password = 'old-password') => service.login({ email: user.email, password });
  return { service, user, store, signIn, verificationLinks, resetLinks };
}

describe('signed-in devices', () => {
  it('keeps the first device signed in when a second one signs in', async () => {
    const { service, signIn } = setup();
    const laptop = await signIn();
    const phone = await signIn();

    const next = await service.refreshToken(laptop.refreshToken);
    expect(next.rotated).toBe(true);
    await expect(service.refreshToken(phone.refreshToken)).resolves.toMatchObject({ rotated: true });
    await expect(service.refreshToken(next.refreshToken)).resolves.toMatchObject({ rotated: true });
  });

  it('signs out one device and leaves the other alone', async () => {
    const { service, signIn } = setup();
    const laptop = await signIn();
    const phone = await signIn();

    await service.signOutDevice(phone.refreshToken);

    await expect(service.refreshToken(phone.refreshToken)).rejects.toThrow(UnauthorizedException);
    await expect(service.refreshToken(laptop.refreshToken)).resolves.toMatchObject({ rotated: true });
  });

  it('changes the password, keeps this device and signs out the others', async () => {
    const { service, signIn } = setup();
    const other = await signIn();

    await expect(
      service.changePassword('user-1', { currentPassword: 'wrong', newPassword: 'new-password' }),
    ).rejects.toMatchObject({ status: 400, response: { field: 'currentPassword' } });

    const current = await service.changePassword('user-1', {
      currentPassword: 'old-password',
      newPassword: 'new-password',
    });

    await expect(service.refreshToken(other.refreshToken)).rejects.toThrow(UnauthorizedException);
    await expect(service.refreshToken(current.refreshToken)).resolves.toMatchObject({ rotated: true });
    await expect(signIn('old-password')).rejects.toThrow(UnauthorizedException);
    await expect(signIn('new-password')).resolves.toHaveProperty('accessToken');
    expect(argon2.verify).toHaveBeenCalled();
  });
});

describe('email verification', () => {
  it('accepts the first link after a second one was sent, and a repeated click', async () => {
    const { service, user, verificationLinks } = setup();
    user.emailVerified = false;
    await service.resendEmailVerification({ email: user.email });
    await service.resendEmailVerification({ email: user.email });
    const [first = '', second = ''] = verificationLinks;

    await service.verifyEmail(first);
    expect(user.emailVerified).toBe(true);
    await expect(service.verifyEmail(second)).resolves.toHaveProperty('message');
  });

  it('rejects other tokens and links for an old address', async () => {
    const { service, user, signIn, verificationLinks } = setup();
    const { accessToken } = await signIn();
    user.emailVerified = false;
    await service.resendEmailVerification({ email: user.email });
    user.email = 'new@example.com';

    await expect(service.verifyEmail(accessToken)).rejects.toMatchObject({ status: 400 });
    await expect(service.verifyEmail(verificationLinks[0] ?? '')).rejects.toMatchObject({ status: 400 });
    expect(user.emailVerified).toBe(false);
  });

  it('counts a password reset as verified', async () => {
    const { service, user, signIn, resetLinks } = setup();
    user.emailVerified = false;
    await service.requestPasswordReset({ email: user.email });
    await service.resetPassword({ token: resetLinks[0] ?? '', password: 'new-password' });

    expect(user.emailVerified).toBe(true);
    await expect(signIn('new-password')).resolves.toHaveProperty('accessToken');
  });
});
