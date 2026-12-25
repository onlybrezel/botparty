import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ModPage from './page';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  setSession: vi.fn(),
  request: vi.fn(),
  getMe: vi.fn(),
  getAdminUsers: vi.fn(),
  updateAdminUser: vi.fn(),
  getModerationOverview: vi.fn(),
  getGlobalProfanityOverview: vi.fn(),
  moderateRobotUser: vi.fn(),
  removeChatMessages: vi.fn(),
  listAdminRecordings: vi.fn(),
}));

vi.mock('next/navigation', () => {
  const router = { replace: mocks.replace };
  return { useRouter: () => router };
});
vi.mock('@/lib/store', () => ({
  useAuth: () => ({
    accessToken: 'token',
    hasHydrated: true,
    userId: 'admin-1',
    setSession: mocks.setSession,
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/api', () => ({
  api: {
    request: mocks.request,
    users: {
      getMe: mocks.getMe,
      getAdminUsers: mocks.getAdminUsers,
      updateAdminUser: mocks.updateAdminUser,
    },
    moderation: {
      getModerationOverview: mocks.getModerationOverview,
      getGlobalProfanityOverview: mocks.getGlobalProfanityOverview,
      moderateRobotUser: mocks.moderateRobotUser,
      removeChatMessages: mocks.removeChatMessages,
      listAdminRecordings: mocks.listAdminRecordings,
    },
    robots: {},
  },
}));

const owner = { id: 'o', username: 'olga', displayName: null };
const robots = [
  { id: 'r1', name: 'Quiet Bot', slug: 'quiet', status: 'OFFLINE', description: null, visibility: 'PUBLIC', accessMode: 'OPEN', owner, takenOffline: true },
  { id: 'r2', name: 'Loud Bot', slug: 'loud', status: 'ONLINE', description: 'Beeps', visibility: 'UNLISTED', accessMode: 'LINK_ONLY', owner: { ...owner, username: 'max' }, takenOffline: false },
];
const timeout = {
  id: 't1', action: 'TIMEOUT', reason: 'Spam', expiresAt: '2030-01-01T10:00:00.000Z',
  robot: { id: 'r2', name: 'Loud Bot', slug: 'loud' },
  user: { id: 'u9', username: 'noisy', displayName: null }, moderator: null,
};
const report = {
  id: 'rep1', status: 'OPEN', reason: 'Unsafe', details: 'Drives into the street',
  createdAt: '2026-12-01T10:00:00.000Z', resolvedAt: null,
  reporter: { id: 'u1', username: 'anna', displayName: null },
  robot: { id: 'r2', name: 'Loud Bot', slug: 'loud', takenOffline: false }, user: null,
};
const users = [
  { id: 'u1', username: 'anna', displayName: 'Anna', email: 'anna@example.test', role: 'USER', isActive: true, credits: 5, balance: 9, lastLoginAt: null },
  { id: 'u2', username: 'dana', displayName: 'Dana', email: 'dana@example.test', role: 'USER', isActive: false, credits: 0, balance: 0, lastLoginAt: null },
];

const open = async (role: string, section?: string) => {
  mocks.getMe.mockResolvedValue({ role });
  render(<ModPage />);
  const sections = await screen.findByRole('navigation', { name: 'Moderation sections' });
  if (section) fireEvent.click(within(sections).getByRole('button', { name: section }));
  return sections;
};

describe('moderation page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith('/moderation/reports?') ? [report] : {}),
    );
    mocks.getAdminUsers.mockResolvedValue(users);
    mocks.getModerationOverview.mockResolvedValue({ robots, activeRestrictions: [timeout] });
    mocks.getGlobalProfanityOverview.mockResolvedValue({ events: [] });
    mocks.moderateRobotUser.mockResolvedValue({});
  });

  it('sends people without a staff role away', async () => {
    mocks.getMe.mockResolvedValue({ role: 'USER' });
    render(<ModPage />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows moderators no System page, no payment pages and no robot editing', async () => {
    const sections = await open('MOD', 'Robots');
    expect(within(sections).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Needs attention', 'Robots', 'Users',
    ]);
    expect(within(sections).queryByRole('link')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Take offline: Loud Bot' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it('lifts a timeout and closes a report', async () => {
    await open('MOD');
    fireEvent.click(await screen.findByRole('button', { name: 'Lift timeout for noisy' }));
    await waitFor(() =>
      expect(mocks.moderateRobotUser).toHaveBeenCalledWith('r2', { targetUserId: 'u9', action: 'UNBAN' }),
    );
    expect(screen.getByText('Drives into the street')).toBeInTheDocument();
    const close = screen.getByRole('button', { name: 'Close report' });
    await waitFor(() => expect(close).toBeEnabled());
    fireEvent.click(close);
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith('/moderation/reports/rep1', {
        method: 'PATCH',
        body: '{"status":"RESOLVED"}',
      }),
    );
  });

  it('acts on the reported person from the report', async () => {
    mocks.request.mockResolvedValue([{ ...report, user: { id: 'u9', username: 'noisy' } }]);
    mocks.removeChatMessages.mockResolvedValue({ removed: 2 });
    await open('MOD');
    expect(await screen.findByRole('link', { name: 'Open room' })).toHaveAttribute('href', '/robot/loud');

    const remove = screen.getByRole('button', { name: 'Remove chat messages' });
    fireEvent.click(remove);
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('from noisy in Loud Bot?'));
    expect(mocks.removeChatMessages).toHaveBeenCalledWith({ userId: 'u9', robotId: 'r2' });
    await waitFor(() => expect(remove).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Time out 10 minutes' }));
    expect(mocks.moderateRobotUser).toHaveBeenLastCalledWith('r2', {
      targetUserId: 'u9', action: 'TIMEOUT', reason: 'Unsafe', durationSec: 600,
    });
    await waitFor(() => expect(remove).toBeEnabled());

    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(mocks.moderateRobotUser).toHaveBeenCalledTimes(1);
  });

  it('removes messages in all rooms when the report names no robot', async () => {
    mocks.request.mockResolvedValue([{ ...report, robot: null, user: { id: 'u9', username: 'noisy' } }]);
    mocks.removeChatMessages.mockResolvedValue({ removed: 0 });
    await open('MOD');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove chat messages' }));
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('in all rooms'));
    expect(mocks.removeChatMessages).toHaveBeenCalledWith({ userId: 'u9' });
    expect(screen.queryByRole('button', { name: 'Ban' })).not.toBeInTheDocument();
  });

  it('does not offer to take a robot offline twice', async () => {
    mocks.request.mockResolvedValue([{ ...report, robot: { ...report.robot, takenOffline: true } }]);
    await open('MOD');
    expect(await screen.findByText(/robot taken offline/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take robot offline' })).not.toBeInTheDocument();
  });

  it('still shows the other lists when one cannot be loaded', async () => {
    mocks.request.mockRejectedValue(new Error('Reports are not available.'));
    await open('MOD');
    expect(await screen.findByText('Reports are not available.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Lift timeout for noisy' })).toBeInTheDocument();
  });

  it('finds robots, takes them offline and allows them again', async () => {
    await open('ADMIN', 'Robots');
    fireEvent.click(await screen.findByRole('button', { name: 'Take offline: Loud Bot' }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/moderation/robots/r2/offline', expect.anything()));
    const allow = screen.getByRole('button', { name: 'Allow again: Quiet Bot' });
    await waitFor(() => expect(allow).toBeEnabled());
    fireEvent.click(allow);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/moderation/robots/r1/online', expect.anything()));

    fireEvent.change(screen.getByLabelText('Search robots'), { target: { value: 'olga' } });
    expect(screen.getByText('Quiet Bot')).toBeInTheDocument();
    expect(screen.queryByText('Loud Bot')).not.toBeInTheDocument();
  });

  it('edits only the name and description of a robot', async () => {
    await open('ADMIN', 'Robots');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Loud Bot' }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save robot' }));
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith('/robots/admin/r2', {
        method: 'PUT',
        body: '{"name":"Loud Bot","description":""}',
      }),
    );
  });

  it('marks deactivated users and can switch them on again', async () => {
    mocks.updateAdminUser.mockResolvedValue({ ...users[1], isActive: true });
    await open('ADMIN', 'Users');
    const row = await screen.findByRole('button', { name: /Dana.*Deactivated/ });
    expect(screen.getByRole('button', { name: /Anna/ })).not.toHaveTextContent('Deactivated');
    expect(row).not.toHaveTextContent('credits');
    fireEvent.click(row);
    fireEvent.click(screen.getByLabelText('Account active'));
    fireEvent.click(screen.getByRole('button', { name: 'Save user' }));
    await waitFor(() => expect(screen.queryByText('Deactivated')).not.toBeInTheDocument());
    expect(mocks.updateAdminUser).toHaveBeenCalledWith('u2', {
      username: 'dana', email: 'dana@example.test', displayName: 'Dana', role: 'USER', isActive: true,
    });
  });

  it('shows admins what is not working', async () => {
    mocks.listAdminRecordings.mockResolvedValue([]);
    const checks = { migrations: 'ok', auth: 'ok', control: 'ok', video: 'error', storage: 'ok' };
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve(path === '/health' ? { checks } : []),
    );
    await open('ADMIN', 'System');
    expect(await screen.findByText('not working')).toBeInTheDocument();
    expect(screen.getByText('not working').closest('li')).toHaveTextContent('Video');
    expect(screen.queryByText('Recordings')).not.toBeInTheDocument();
  });
});
