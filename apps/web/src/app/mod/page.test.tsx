import { useSyncExternalStore } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LiveRoom, ModerationSummary, PersonDetails, SiteSettings } from '@botparty/shared';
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
  getSummary: vi.fn(),
  runRoomAction: vi.fn(),
  getReports: vi.fn(),
  setReportStatus: vi.fn(),
  getChat: vi.fn(),
  removeMessage: vi.fn(),
  getPerson: vi.fn(),
  messageOwner: vi.fn(),
  signOutPerson: vi.fn(),
  getLog: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock('next/navigation', () => {
  const router = { replace: mocks.replace };
  // Like Next: the hook follows the history.
  const listeners = new Set<() => void>();
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => {
      original(...args);
      for (const listener of listeners) listener();
    };
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    window.addEventListener('popstate', listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('popstate', listener);
    };
  };
  return {
    useRouter: () => router,
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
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
    moderation: mocks,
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
  id: 'rep1', status: 'OPEN', reason: 'Dangerous', details: 'Drives into the street',
  createdAt: '2026-12-01T10:00:00.000Z', resolvedAt: null,
  reporter: { id: 'u1', username: 'anna', displayName: null },
  robot: { id: 'r2', name: 'Loud Bot', slug: 'loud', takenOffline: false }, user: null,
};
const users = [
  { id: 'u1', username: 'anna', displayName: 'Anna', email: 'anna@example.test', role: 'USER', isActive: true, credits: 5, balance: 9, lastLoginAt: null },
  { id: 'u2', username: 'dana', displayName: 'Dana', email: 'dana@example.test', role: 'USER', isActive: false, credits: 0, balance: 0, lastLoginAt: null },
];

const room = (id: string, name: string, more: Partial<LiveRoom> = {}): LiveRoom => ({
  robot: { id, name, slug: id, ownerUsername: 'olga' },
  watching: 3, waiting: 0, driver: null, turnEndsAt: null, stoppedBy: null, ...more,
});
const summary = (rooms: LiveRoom[]): ModerationSummary => ({
  watching: 7, driving: 1, robotsOnline: rooms.length, robots: 9, users: 40, newUsersThisWeek: 5,
  turnsToday: 31, openReports: 2, activeRestrictions: 1, rooms,
});
const person: PersonDetails = {
  id: 'u2', username: 'dana', displayName: 'Dana', role: 'USER', isActive: false,
  createdAt: '2026-11-01T10:00:00.000Z', lastLoginAt: null, email: 'dana@example.test', emailVerified: true,
  robots: [], turns: 4, messages: 12, restrictions: [], reports: [],
};
const message = {
  id: 'm1', content: 'Buy my coins', createdAt: '2026-12-01T10:00:00.000Z', removed: false,
  user: { id: 'u9', username: 'noisy', displayName: null },
  robot: { id: 'r2', name: 'Loud Bot', slug: 'loud', ownerUsername: 'max' },
};
const settings: SiteSettings = { registrationOpen: true, guestChat: true, blockedWords: ['casino'], notice: null };

const pick = async (menu: string | RegExp, item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: menu }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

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
    window.history.replaceState(null, '', '/mod');
    mocks.request.mockResolvedValue([]);
    mocks.getSummary.mockResolvedValue(summary([room('r2', 'Loud Bot')]));
    mocks.getReports.mockResolvedValue([report]);
    mocks.setReportStatus.mockResolvedValue({});
    mocks.getChat.mockResolvedValue({ messages: [message], nextBefore: null });
    mocks.getPerson.mockResolvedValue(person);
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
      'Overview', 'Reports', 'Chat', 'Bans', 'Robots', 'Users', 'Log',
    ]);
    expect(within(sections).queryByRole('link')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Take offline: Loud Bot' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it('keeps the view in the address, so reload and back work', async () => {
    const sections = await open('MOD', 'Bans');
    expect(window.location.search).toBe('?view=bans');
    expect(await screen.findByRole('button', { name: /^Lift timeout for noisy/ })).toBeInTheDocument();
    window.history.back();
    await waitFor(() =>
      expect(within(sections).getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'page'),
    );
  });

  it('shows moderators the overview when the address names the System page', async () => {
    window.history.replaceState(null, '', '/mod?view=system');
    await open('MOD');
    expect(await screen.findByRole('heading', { name: 'Live rooms' })).toBeInTheDocument();
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it('stops a robot at once and asks before driving is allowed again', async () => {
    mocks.runRoomAction.mockResolvedValue({ ok: true });
    await open('MOD');
    fireEvent.click(await screen.findByRole('button', { name: 'Emergency stop: Loud Bot' }));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(mocks.runRoomAction).toHaveBeenCalledWith('r2', 'stop');

    mocks.getSummary.mockResolvedValue(summary([room('r2', 'Loud Bot', { stoppedBy: 'anna' })]));
    document.dispatchEvent(new Event('visibilitychange'));
    const release = await screen.findByRole('button', { name: 'Allow driving: Loud Bot' });
    expect(screen.getByText('Emergency stop, pressed by anna')).toBeInTheDocument();
    await waitFor(() => expect(release).toBeEnabled());
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(release);
    expect(mocks.runRoomAction).toHaveBeenCalledTimes(1);
  });

  it('keeps the rooms in their order when the numbers change', async () => {
    mocks.getSummary.mockResolvedValue(summary([room('a', 'First'), room('b', 'Second')]));
    await open('MOD');
    await screen.findByRole('link', { name: 'Open room of First' });
    mocks.getSummary.mockResolvedValue(
      summary([room('c', 'Third'), room('b', 'Second', { watching: 99 }), room('a', 'First')]),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    await screen.findByText('99 watching, 0 waiting');
    expect(screen.getAllByRole('link', { name: /^Open room of/ }).map((link) => link.getAttribute('aria-label'))).toEqual([
      'Open room of First', 'Open room of Second', 'Open room of Third',
    ]);
  });

  it('ends a turn and writes to the owner from the menu', async () => {
    mocks.runRoomAction.mockResolvedValue({ ok: true });
    mocks.messageOwner.mockResolvedValue({ sent: true });
    mocks.getSummary.mockResolvedValue(
      summary([room('r2', 'Loud Bot', { driver: { id: 'u1', username: 'anna' }, turnEndsAt: '2030-01-01T10:00:00.000Z' })]),
    );
    await open('MOD');
    await pick('More for Loud Bot', 'End turn');
    expect(mocks.runRoomAction).toHaveBeenCalledWith('r2', 'end-turn');

    await pick('More for Loud Bot', 'Message owner');
    const send = screen.getByRole('button', { name: 'Send message' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: ' Please check the camera. ' } });
    fireEvent.click(send);
    await waitFor(() => expect(mocks.messageOwner).toHaveBeenCalledWith('r2', 'Please check the camera.'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('lifts a timeout', async () => {
    await open('MOD', 'Bans');
    fireEvent.click(await screen.findByRole('button', { name: 'Lift timeout for noisy in Loud Bot' }));
    await waitFor(() =>
      expect(mocks.moderateRobotUser).toHaveBeenCalledWith('r2', { targetUserId: 'u9', action: 'UNBAN' }),
    );
  });

  it('closes a report and opens it again', async () => {
    await open('MOD', 'Reports');
    expect(await screen.findByText('Drives into the street')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close report' }));
    await waitFor(() => expect(mocks.setReportStatus).toHaveBeenCalledWith('rep1', 'RESOLVED'));

    fireEvent.click(screen.getByRole('button', { name: 'Closed' }));
    const reopen = await screen.findByRole('button', { name: 'Reopen report' });
    expect(mocks.getReports).toHaveBeenLastCalledWith('RESOLVED');
    fireEvent.click(reopen);
    await waitFor(() => expect(mocks.setReportStatus).toHaveBeenLastCalledWith('rep1', 'OPEN'));
  });

  it('times out the reported person and removes their messages', async () => {
    mocks.getReports.mockResolvedValue([{ ...report, user: { id: 'u9', username: 'noisy' } }]);
    mocks.removeChatMessages.mockResolvedValue({ removed: 2 });
    await open('MOD', 'Reports');
    fireEvent.click(await screen.findByRole('button', { name: 'Time out or ban' }));
    expect(screen.getByLabelText('Reason')).toHaveValue('Dangerous');
    fireEvent.click(screen.getByLabelText('7 days'));
    fireEvent.click(screen.getByRole('button', { name: 'Spam' }));
    fireEvent.click(screen.getByLabelText('Also remove their chat messages'));
    fireEvent.click(screen.getByRole('button', { name: 'Time out' }));
    await waitFor(() => expect(mocks.removeChatMessages).toHaveBeenCalledWith({ userId: 'u9', robotId: 'r2' }));
    expect(mocks.moderateRobotUser).toHaveBeenCalledWith('r2', {
      targetUserId: 'u9', action: 'TIMEOUT', reason: 'Spam', durationSec: 604_800,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the dialog open and says why a ban did not work', async () => {
    mocks.getReports.mockResolvedValue([{ ...report, user: { id: 'u9', username: 'noisy' } }]);
    mocks.moderateRobotUser.mockRejectedValue(new Error('User is already banned'));
    await open('MOD', 'Reports');
    fireEvent.click(await screen.findByRole('button', { name: 'Time out or ban' }));
    fireEvent.click(screen.getByLabelText('For good'));
    fireEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(await screen.findByText('User is already banned')).toBeInTheDocument();
    expect(mocks.moderateRobotUser).toHaveBeenCalledWith('r2', {
      targetUserId: 'u9', action: 'BAN', reason: 'Dangerous',
    });
  });

  it('removes messages in all rooms when the report names no robot', async () => {
    mocks.getReports.mockResolvedValue([{ ...report, robot: null, user: { id: 'u9', username: 'noisy' } }]);
    mocks.removeChatMessages.mockResolvedValue({ removed: 0 });
    await open('MOD', 'Reports');
    await pick(/^More for this report/, 'Remove chat messages');
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('in all rooms'));
    expect(mocks.removeChatMessages).toHaveBeenCalledWith({ userId: 'u9' });
  });

  it('does not offer to take a robot offline twice', async () => {
    mocks.getReports.mockResolvedValue([{ ...report, robot: { ...report.robot, takenOffline: true } }]);
    await open('MOD', 'Reports');
    expect(await screen.findByText(/robot taken offline/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^More for this report/ }));
    expect(screen.queryByRole('menuitem', { name: 'Take robot offline' })).not.toBeInTheDocument();
  });

  it('says when a list cannot be loaded and tries again', async () => {
    mocks.getReports.mockRejectedValueOnce(new Error('Reports are not available.'));
    await open('MOD', 'Reports');
    expect(await screen.findByText(/Reports are not available\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Drives into the street')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('searches the chat, loads older messages and removes one', async () => {
    mocks.removeMessage.mockResolvedValue({ removed: 1 });
    mocks.getChat.mockImplementation(({ before }: { before?: string }) =>
      Promise.resolve(
        before
          ? { messages: [{ ...message, id: 'm0', content: 'Older one' }], nextBefore: null }
          : { messages: [message], nextBefore: 'm1' },
      ),
    );
    await open('MOD', 'Chat');
    fireEvent.click(await screen.findByRole('button', { name: 'Show older messages' }));
    expect(await screen.findByText('Older one')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older messages' })).not.toBeInTheDocument();

    const [remove] = screen.getAllByRole('button', { name: 'Remove message from noisy' });
    if (remove) fireEvent.click(remove);
    await waitFor(() => expect(mocks.removeMessage).toHaveBeenCalledWith('m1'));

    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value: 'coins' } });
    await waitFor(() => expect(mocks.getChat).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'coins' })));
  });

  it('writes the log as sentences, also for actions it does not know', async () => {
    const entry = { createdAt: new Date().toISOString(), actor: { id: 'u5', username: 'mona', displayName: null } };
    mocks.getLog.mockResolvedValue({
      entries: [
        { ...entry, id: '1', action: 'take_robot_offline', target: 'Loud Bot', detail: null },
        { ...entry, id: '2', action: 'payout_approved', target: 'p1', detail: 'by hand' },
        { ...entry, id: '3', action: 'ban', target: null, detail: null, actor: null },
      ],
      nextBefore: null,
    });
    await open('MOD', 'Log');
    await screen.findByRole('heading', { name: 'Today' });
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[0]).toContain('mona took Loud Bot offline');
    expect(rows[1]).toContain('mona: payout approved (p1)by hand');
    expect(rows[2]).toContain('A deleted account banned somebody');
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

  it('opens a person and lets admins activate and edit the account', async () => {
    mocks.updateAdminUser.mockResolvedValue({ ...users[1], isActive: true });
    await open('ADMIN', 'Users');
    const row = await screen.findByRole('button', { name: /Dana.*Deactivated/ });
    expect(screen.getByRole('button', { name: /Anna/ })).not.toHaveTextContent('Deactivated');
    expect(row).not.toHaveTextContent('credits');
    fireEvent.click(row);
    expect(window.location.search).toBe('?view=users&person=u2');

    fireEvent.click(await screen.findByRole('button', { name: 'Activate' }));
    expect(mocks.updateAdminUser).toHaveBeenLastCalledWith('u2', { isActive: true });

    fireEvent.click(screen.getByRole('button', { name: 'Edit account' }));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Dana B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save user' }));
    await waitFor(() =>
      expect(mocks.updateAdminUser).toHaveBeenLastCalledWith('u2', {
        username: 'dana', email: 'dana@example.test', displayName: 'Dana B', role: 'USER',
      }),
    );
  });

  it('shows moderators a person without the account actions', async () => {
    window.history.replaceState(null, '', '/mod?view=users&person=u2');
    mocks.getPerson.mockResolvedValue({ ...person, email: null });
    await open('MOD');
    expect(await screen.findByRole('heading', { name: 'Dana' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument();
    for (const name of ['Edit account', 'Sign out everywhere', 'Activate', 'Deactivate']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('asks for the robot when a person is timed out from their page', async () => {
    window.history.replaceState(null, '', '/mod?view=users&person=u2');
    await open('MOD');
    fireEvent.click(await screen.findByRole('button', { name: 'Time out or ban' }));
    const submit = screen.getByRole('button', { name: 'Time out' });
    expect(submit).toBeDisabled();
    await screen.findByRole('option', { name: 'Loud Bot' });
    fireEvent.change(screen.getByLabelText('Robot'), { target: { value: 'r2' } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.moderateRobotUser).toHaveBeenCalledWith('r2', {
        targetUserId: 'u2', action: 'TIMEOUT', durationSec: 600,
      }),
    );
  });

  it('saves the site settings only on request', async () => {
    mocks.getSettings.mockResolvedValue(settings);
    mocks.saveSettings.mockImplementation((next: SiteSettings) => Promise.resolve(next));
    mocks.request.mockResolvedValue({ checks: {} });
    await open('ADMIN', 'System');
    const save = await screen.findByRole('button', { name: 'Save settings' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Guests may chat'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove casino' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Blocked words' }), { target: { value: 'Lottery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.change(screen.getByLabelText('Notice at the top of the site'), { target: { value: 'Back at 8.' } });
    expect(screen.getByText('Not saved yet.')).toBeInTheDocument();
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    fireEvent.click(save);
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(mocks.saveSettings).toHaveBeenCalledWith({
      registrationOpen: true, guestChat: false, blockedWords: ['lottery'],
      notice: { text: 'Back at 8.', until: null },
    });
    expect(save).toBeDisabled();
  });

  it('shows admins what is not working', async () => {
    mocks.listAdminRecordings.mockResolvedValue([]);
    mocks.getSettings.mockResolvedValue(settings);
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
