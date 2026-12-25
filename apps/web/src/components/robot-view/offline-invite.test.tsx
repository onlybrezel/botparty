import { render, screen } from '@testing-library/react';
import { RobotAccessMode } from '@botparty/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRobotPublic } from '@/test/robot-fixtures';
import { OfflineInvite } from './offline-invite';

const mocks = vi.hoisted(() => ({ token: 'token' as string | null, search: 'invite=join-1', verify: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock('@/lib/store', () => ({ useAuth: () => ({ accessToken: mocks.token, hasHydrated: true }) }));
vi.mock('@/lib/api', () => ({ api: { setToken: vi.fn(), robots: { verifyRobotAccess: mocks.verify } } }));

const robot = createRobotPublic({ id: 'robot-1', accessMode: RobotAccessMode.ALLOWED_USERS });

describe('an invite link of an offline robot', () => {
  beforeEach(() => {
    Object.assign(mocks, { token: 'token', search: 'invite=join-1' });
    mocks.verify.mockReset().mockResolvedValue({ token: 'grant' });
  });

  it('puts a signed-in person on the list', async () => {
    render(<OfflineInvite robot={robot} />);
    expect(await screen.findByText(/^You are invited\./)).toBeInTheDocument();
    expect(mocks.verify).toHaveBeenCalledWith('robot-1', { inviteCode: 'join-1' });
  });

  it('says when the link does not work any more', async () => {
    mocks.verify.mockRejectedValue(new Error('403'));
    render(<OfflineInvite robot={robot} />);
    expect(await screen.findByText(/does not work any more/)).toBeInTheDocument();
  });

  it('brings guests back with the invite after signing in', () => {
    mocks.token = null;
    render(<OfflineInvite robot={robot} />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toContain(
      encodeURIComponent('?invite=join-1'),
    );
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('shows nothing without an invite', () => {
    mocks.search = '';
    const { container } = render(<OfflineInvite robot={robot} />);
    expect(container).toBeEmptyDOMElement();
  });
});
