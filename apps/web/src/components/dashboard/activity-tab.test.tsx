import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RestrictionEntry, RobotActivity } from '@botparty/shared';
import { createRobotManaged } from '@/test/robot-fixtures';
import { ActivityTab, driveTime } from './activity-tab';

const mocks = vi.hoisted(() => ({ request: vi.fn(), moderate: vi.fn() }));
vi.mock('@/lib/api', () => ({
  api: { request: mocks.request, moderation: { moderateRobotUser: mocks.moderate } },
}));

const person = (id: string) => ({ id, username: id, displayName: null });
const NOW = Date.parse('2026-12-24T12:00:00Z');
const robotRef = { id: 'robot-1', name: 'Test Robot', slug: 'test-robot', ownerUsername: 'owner' };
const ban: RestrictionEntry = {
  id: 'r1', action: 'BAN', reason: 'Rude', createdAt: '2026-12-20T10:00:00Z', expiresAt: null, active: true,
  user: person('mallory'), robot: robotRef, moderator: null,
};
const quiet: RobotActivity = {
  driver: null, turnEndsAt: null, stoppedBy: null, watching: 0, line: [],
  week: { turns: 0, people: 0, driveMs: 0 }, recentDrivers: [], restrictions: [],
};
const busy: RobotActivity = {
  ...quiet,
  driver: { id: 'anna', username: 'anna' },
  turnEndsAt: new Date(NOW + 42_000).toISOString(),
  watching: 12,
  line: [{ ...person('ben'), position: 1 }, { ...person('carla'), position: 2 }],
  week: { turns: 41, people: 1, driveMs: 80 * 60_000 },
  recentDrivers: [
    { ...person('anna'), turns: 3, driveMs: 240_000, lastAt: new Date(NOW - 7_200_000).toISOString() },
    { ...person('mallory'), turns: 1, driveMs: 30_000, lastAt: new Date(NOW - 7_200_000).toISOString() },
    { ...person('owner-1'), turns: 1, driveMs: 30_000, lastAt: new Date(NOW - 7_200_000).toISOString() },
  ],
  restrictions: [ban, { ...ban, id: 'r2', user: person('old'), active: false }],
};

const button = (name: string) => screen.getByRole('button', { name });
const actions = () => mocks.request.mock.calls.filter(([, options]) => options).map(([path, options]) => [
  (options as RequestInit).method, path,
]);

async function show(activity: RobotActivity, robot = createRobotManaged()) {
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(path.endsWith('/activity') ? activity : { ok: true }),
  );
  render(<ActivityTab robot={robot} />);
  await screen.findByRole('heading', { name: 'This week' });
}

describe('ActivityTab', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows who drives, who waits, the week, the last drivers and the bans', async () => {
    await show(busy);
    expect(screen.getByText('anna is driving')).toBeInTheDocument();
    expect(screen.getByText('0:42 left')).toBeInTheDocument();
    expect(screen.getByText('12 watching, 2 in line')).toBeInTheDocument();
    expect(screen.getByText('41 turns by 1 person, 1 h 20 min of driving.')).toBeInTheDocument();
    expect(screen.getByText('3 turns, 4 min, 2 hours ago')).toBeInTheDocument();
    expect(screen.getByText(/^Banned since 20 Dec, .*: Rude$/)).toBeInTheDocument();
    expect(screen.queryByText('old')).not.toBeInTheDocument();
    // Neither the owner nor somebody who is banned already.
    expect(screen.getAllByRole('button', { name: /^Time out or ban/ })).toHaveLength(1);
  });

  it('has nothing to press when nobody was there yet', async () => {
    await show(quiet);
    expect(screen.getByText('Nobody is driving.')).toBeInTheDocument();
    expect(screen.getByText('Nobody has driven yet.')).toBeInTheDocument();
    expect(button('End turn')).toBeDisabled();
    expect(button('Clear line')).toBeDisabled();
    expect(button('Emergency stop')).toBeEnabled();
  });

  it('shows an offline robot without actions', async () => {
    await show(quiet, createRobotManaged({ status: 'OFFLINE' } as never));
    expect(screen.getByText('The robot is offline.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stops at once, but asks before it ends a turn or clears the line', async () => {
    await show(busy);
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(button('End turn'));
    fireEvent.click(button('Clear line'));
    expect(actions()).toEqual([]);
    fireEvent.click(button('Emergency stop'));
    fireEvent.click(button('Emergency stop'));
    await waitFor(() => expect(actions()).toEqual([['POST', '/robots/robot-1/room/stop']]));
    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(button('End turn'));
    fireEvent.click(button('Clear line'));
    fireEvent.click(button('Remove ben'));
    await waitFor(() => expect(actions().slice(1)).toEqual([
      ['POST', '/robots/robot-1/room/end-turn'],
      ['POST', '/robots/robot-1/room/clear-line'],
      ['DELETE', '/robots/robot-1/line/ben'],
    ]));
  });

  it('allows driving again after an emergency stop', async () => {
    await show({ ...quiet, stoppedBy: 'anna' });
    expect(screen.getByRole('status')).toHaveTextContent('Emergency stop is on. Pressed by anna.');
    fireEvent.click(button('Allow driving'));
    await waitFor(() => expect(actions()).toEqual([['POST', '/robots/robot-1/room/release-stop']]));
  });

  it('times out for a while or bans for good, and lifts a ban', async () => {
    await show(busy);
    mocks.moderate.mockResolvedValue({});
    fireEvent.click(button('Time out or ban anna'));
    let dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('How long'), { target: { value: '86400' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Time out' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.moderate).toHaveBeenLastCalledWith('robot-1', { targetUserId: 'anna', action: 'TIMEOUT', durationSec: 86_400 });

    fireEvent.click(await screen.findByRole('button', { name: 'Time out or ban anna' }));
    dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('How long'), { target: { value: '0' } });
    fireEvent.change(dialog.getByLabelText('Reason (optional)'), { target: { value: ' Rams the wall ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Ban' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.moderate).toHaveBeenLastCalledWith('robot-1', { targetUserId: 'anna', action: 'BAN', reason: 'Rams the wall' });

    fireEvent.click(await screen.findByRole('button', { name: 'Lift the ban of mallory' }));
    await waitFor(() => expect(mocks.moderate).toHaveBeenLastCalledWith('robot-1', { targetUserId: 'mallory', action: 'UNBAN' }));
  });

  it('refreshes by itself and keeps the last state when that fails', async () => {
    await show(quiet);
    mocks.request.mockResolvedValue(busy);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByText('anna is driving')).toBeInTheDocument();
    mocks.request.mockRejectedValue(new Error('Offline'));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByText('anna is driving')).toBeInTheDocument();
  });

  it('says so when nothing can be loaded, and tries again', async () => {
    mocks.request.mockRejectedValue(new Error('Database is resting.'));
    render(<ActivityTab robot={createRobotManaged()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Database is resting.');
    mocks.request.mockResolvedValue(quiet);
    fireEvent.click(button('Try again'));
    expect(await screen.findByText('Nobody is driving.')).toBeInTheDocument();
  });
});

it('writes driving time in short', () => {
  expect([0, 35_000, 60_000, 3_600_000, 4_800_000].map(driveTime)).toEqual(['0 s', '35 s', '1 min', '1 h', '1 h 20 min']);
});
