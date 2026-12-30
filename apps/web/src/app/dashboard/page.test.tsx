import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RobotAccessMode, RobotStatus, RobotVisibility } from '@botparty/shared';
import type { OwnerRobot } from '@/lib/api/owner';
import { createRobotManaged } from '@/test/robot-fixtures';
import DashboardPage from './page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  query: '',
  request: vi.fn(),
  getMyRobots: vi.fn(),
}));

vi.mock('next/navigation', () => {
  const router = { push: mocks.push, replace: vi.fn() };
  return { useRouter: () => router, useSearchParams: () => new URLSearchParams(mocks.query) };
});
vi.mock('@/lib/store', () => ({ useAuth: () => ({ accessToken: 'token', hasHydrated: true }) }));
vi.mock('@/lib/api', () => ({
  api: {
    request: mocks.request,
    robots: {
      getMyRobots: mocks.getMyRobots,
      getAllowedUsers: vi.fn().mockResolvedValue([]),
      ensureRobotInviteCode: vi.fn().mockResolvedValue({ inviteCode: 'join-1' }),
      getViewerToken: vi.fn().mockRejectedValue(new Error('no video')),
      getRobotIngressCameras: vi.fn().mockResolvedValue([]),
      listRobotWebhooks: vi.fn().mockResolvedValue([]),
    },
  },
}));

const open = { connected: false, camera: false, command: false, emergencyStopTested: false };
const ready = { connected: true, camera: true, command: true, emergencyStopTested: true };

const robot = (overrides: Partial<OwnerRobot>): OwnerRobot => ({ ...createRobotManaged(), ...overrides });
const newRobot = robot({
  id: 'new',
  name: 'My Rover',
  status: RobotStatus.OFFLINE,
  visibility: RobotVisibility.PRIVATE,
  goLive: open,
});

function apiError(message: string, details: object) {
  return Object.assign(new Error(message), { status: 400, ...details });
}

const updates = () =>
  mocks.request.mock.calls
    .filter(([, options]) => (options as RequestInit | undefined)?.method === 'PUT')
    .map(([, options]) => JSON.parse(String((options as RequestInit).body)) as Record<string, unknown>);

describe('dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.query = '';
    window.location.hash = '';
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    mocks.request.mockImplementation((path: string) =>
      path.endsWith('/telemetry') ? Promise.resolve({ latest: null }) : Promise.resolve({}),
    );
  });

  it('offers only to add a robot when there is none', async () => {
    mocks.getMyRobots.mockResolvedValue([]);
    render(<DashboardPage />);
    expect(await screen.findByText('No robots yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add robot' })).toHaveAttribute('href', '#new-robot');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('opens a single robot directly', async () => {
    mocks.getMyRobots.mockResolvedValue([robot({ name: 'Only One' })]);
    render(<DashboardPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Only One' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['General', 'Activity', 'Controls', 'Advanced']);
  });

  it('lists several robots with live ones first', async () => {
    mocks.getMyRobots.mockResolvedValue([
      robot({ id: '1', name: 'Asleep', status: RobotStatus.OFFLINE }),
      robot({ id: '2', name: 'Zippy', status: RobotStatus.BUSY, viewerCount: 4, accessMode: RobotAccessMode.PASSWORD }),
    ]);
    render(<DashboardPage />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^ZZippyPasswordIn use4viewersSettingsOpen room$/),
      expect.stringMatching(/^AAsleepEveryoneOffline0viewersSettingsOpen room$/),
    ]);
    expect(screen.getByRole('link', { name: 'Settings of Zippy' })).toHaveAttribute('href', '/dashboard?robot=2');
  });

  it('shows the message from the server when loading fails', async () => {
    mocks.getMyRobots.mockRejectedValue(new Error('Database is resting.'));
    render(<DashboardPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Database is resting.');
    mocks.getMyRobots.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No robots yet.')).toBeInTheDocument();
  });

  it('walks from the name to the code and waits until the robot is online', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.location.hash = '#new-robot';
      mocks.getMyRobots.mockResolvedValue([]);
      mocks.request.mockResolvedValue({ ...newRobot, claimToken: 'code-123' });
      render(<DashboardPage />);
      fireEvent.change(await screen.findByLabelText('Name'), { target: { value: ' My Rover ' } });
      mocks.getMyRobots.mockResolvedValue([newRobot]);
      fireEvent.click(screen.getByRole('button', { name: 'Create robot' }));

      expect(await screen.findByText('code-123')).toBeInTheDocument();
      expect(mocks.request).toHaveBeenCalledWith('/robots', { method: 'POST', body: '{"name":"My Rover"}' });
      expect(screen.getByText('This code is shown only once.')).toBeInTheDocument();
      expect(screen.getByText(/releases\/latest\/download\/install\.sh \| sudo sh$/)).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Waiting for My Rover...');

      mocks.getMyRobots.mockResolvedValue([
        { ...newRobot, status: RobotStatus.ONLINE, goLive: { ...open, connected: true } },
      ]);
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      expect(await screen.findByRole('heading', { name: 'My Rover is online' })).toBeInTheDocument();

      mocks.request.mockRejectedValue(
        apiError('Not ready', { code: 'GO_LIVE_INCOMPLETE', missingSteps: ['camera', 'emergencyStopTested'] }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Make public' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Not public yet. Still missing: camera, emergency stop.',
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('robot page', () => {
  const show = async (shown: OwnerRobot) => {
    mocks.getMyRobots.mockResolvedValue([shown]);
    render(<DashboardPage />);
    await screen.findByRole('heading', { level: 1, name: shown.name });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
    // An empty room, and nothing reported by the robot.
    mocks.request.mockResolvedValue({ people: [], guests: 0, latest: null });
  });

  it('explains a robot taken offline by staff instead of asking to connect it', async () => {
    await show(robot({ name: 'Rover', takenOffline: true, goLive: open }));
    expect(screen.getByText(/until staff allow it again/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Connect it' })).not.toBeInTheDocument();
  });

  it('helps with a robot that was online before, and shows the install steps only for a new one', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString();
    await show(robot({ name: 'Rover', status: RobotStatus.OFFLINE, goLive: open, lastOnlineAt: twoHoursAgo }));
    expect(screen.getByText(/^Last online 2 hours ago/)).toBeInTheDocument();
    expect(screen.getByText('sudo botparty-robot check')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Connect it' })).not.toBeInTheDocument();
  });

  it.each([
    ['PRIVATE', 'PASSWORD', 'Make public', 'PUBLIC', 'PASSWORD'],
    ['PRIVATE', 'LINK_ONLY', 'Make public', 'UNLISTED', 'LINK_ONLY'],
    ['PRIVATE', 'ALLOWED_USERS', 'Make public', 'UNLISTED', 'ALLOWED_USERS'],
    ['PRIVATE', 'OPEN', 'Make public', 'PUBLIC', 'OPEN'],
    ['PUBLIC', 'PASSWORD', 'Make private', 'PRIVATE', 'PASSWORD'],
    ['UNLISTED', 'ALLOWED_USERS', 'Make private', 'PRIVATE', 'ALLOWED_USERS'],
    ['UNLISTED', 'OPEN', 'Make private', 'PRIVATE', 'LINK_ONLY'],
  ] as const)('%s with %s: %s keeps who may enter', async (visibility, accessMode, button, nextVisibility, nextMode) => {
    await show(robot({ goLive: ready, visibility: RobotVisibility[visibility], accessMode: RobotAccessMode[accessMode] }));
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0]).toMatchObject({ visibility: nextVisibility, accessMode: nextMode });
  });

  it('names the missing steps when saving would make the robot public', async () => {
    await show(robot({ name: 'Rover', visibility: RobotVisibility.PRIVATE }));
    mocks.request.mockRejectedValue(
      apiError('Not ready', { code: 'GO_LIVE_INCOMPLETE', missingSteps: ['command'] }),
    );
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Still missing/)).toBeInTheDocument();
  });

  it('shows a rejected value next to its field, also on another tab', async () => {
    mocks.request.mockImplementation((path: string) =>
      path.endsWith('/telemetry')
        ? Promise.resolve({ latest: null })
        : Promise.reject(apiError('This web address is taken.', { field: 'slug' })),
    );
    await show(robot({ goLive: ready }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const field = await screen.findByLabelText('Web address');
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription('This web address is taken.');
    expect(screen.getByRole('tab', { name: 'Advanced' })).toHaveAttribute('aria-selected', 'true');
  });

  it('saves an emptied description', async () => {
    const shown = robot({ goLive: ready, description: 'Old' });
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('/telemetry') ? { latest: null } : { ...shown, description: null }),
    );
    await show(shown);
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0]).toMatchObject({ description: '' });
  });

  it('does not save a password room without a password', async () => {
    await show(robot({ goLive: ready }));
    fireEvent.change(screen.getByLabelText('Who can enter'), { target: { value: 'PASSWORD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Enter a password.');
    expect(updates()).toHaveLength(0);
  });

  it('records the emergency stop test', async () => {
    await show(robot({ visibility: RobotVisibility.PRIVATE, goLive: { ...ready, emergencyStopTested: false } }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'I tested the emergency stop' }));
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'I tested the emergency stop' })).toBeChecked(),
    );
    expect(mocks.request).toHaveBeenCalledWith('/robots/robot-1/emergency-stop-tested', expect.anything());
  });

  it('says why the motors do not work', async () => {
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('/telemetry') ? { latest: { motorProblem: 'No Arduino found.' } } : {}),
    );
    await show(robot({ goLive: ready }));
    expect(await screen.findByText('No Arduino found.')).toBeInTheDocument();
  });

  it('resets an active emergency stop', async () => {
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('/telemetry') ? { latest: { emergencyStopped: true } } : {}),
    );
    await show(robot({ goLive: ready }));
    expect(await screen.findByText('Emergency stop is active.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow driving again' }));
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith('/robots/robot-1/actions', {
        method: 'POST',
        body: '{"type":"reset_safety"}',
      }),
    );
  });

  it('shows the update command and names a new camera itself', async () => {
    await show(robot({ goLive: ready }));
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }));
    expect(screen.getByRole('button', { name: 'Copy update command' })).toBeInTheDocument();
    expect(screen.queryByText(/Update client/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/camera id/i)).not.toBeInTheDocument();
  });
});
