import { LEGAL_POLICY_VERSIONS } from '@botparty/shared';
import { AuthController } from './auth.controller';

function createController(registrationOpen = true) {
  const configService = {
    get: jest.fn((key: string) => {
      const values: Record<string, string> = {
        AUTH_COOKIE_SECURE: 'false',
        AUTH_COOKIE_SAMESITE: 'strict',
        JWT_REFRESH_EXPIRES_IN: '7d',
      };
      return values[key];
    }),
  };

  const authService = {
    changePassword: jest.fn(),
    signOutDevice: jest.fn(),
    login: jest.fn(),
    refreshToken: jest.fn(),
    register: jest.fn(),
    requestPasswordReset: jest.fn(),
    resendEmailVerification: jest.fn(),
    resetPassword: jest.fn(),
    revokeRefreshTokens: jest.fn(),
    verifyEmail: jest.fn(),
  };

  const site = { current: { registrationOpen, guestChat: true, blockedWords: [], notice: null } };
  return new AuthController(authService, configService, site);
}

function createReply() {
  return { header: jest.fn() };
}

describe('AuthController CSRF bootstrap', () => {
  it('issues a valid token and client-readable API cookie', () => {
    const reply = createReply();

    const result = createController().getCsrfToken(undefined, reply);

    expect(result.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(reply.header).toHaveBeenCalledWith(
      'set-cookie',
      expect.stringContaining(`bp_csrf=${result.csrfToken}; Path=/api/v1`),
    );
  });

  it('keeps an existing valid token stable across tabs and replaces malformed cookies', () => {
    const controller = createController();
    const firstReply = createReply();
    const first = controller.getCsrfToken(undefined, firstReply);

    const secondReply = createReply();
    const second = controller.getCsrfToken(
      `unrelated=value; bp_csrf=${first.csrfToken}`,
      secondReply,
    );
    expect(second.csrfToken).toBe(first.csrfToken);

    const replacement = controller.getCsrfToken('bp_csrf=not-a-valid-token', createReply());
    expect(replacement.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(replacement.csrfToken).not.toBe('not-a-valid-token');
  });
});

describe('AuthController registration', () => {
  const body = {
    username: 'alice',
    email: 'alice@example.test',
    password: 'long-enough',
    acceptedTermsVersion: LEGAL_POLICY_VERSIONS.TERMS,
    acceptedPrivacyVersion: LEGAL_POLICY_VERSIONS.PRIVACY,
  };

  it('refuses new accounts while registration is closed', async () => {
    await expect(createController(false).register(body, createReply())).rejects.toMatchObject({
      status: 403,
      message: 'New accounts are not possible at the moment.',
    });
  });
});
