import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RobotAccessMode, RobotStatus, type RobotPublic } from '@botparty/shared';
import { ApiError } from '@/lib/api';
import { createRobotPublic } from '@/test/robot-fixtures';
import RobotView from './robot-view';

type Player = { onPlaying: () => void; onStreamStalled: () => void; onOpenElsewhere: () => void };

const mocks = vi.hoisted(() => ({
  auth: {
    accessToken: 'token' as string | null,
    userId: 'me' as string | null,
    username: 'me',
    displayName: null,
    role: 'USER',
    hasHydrated: true,
  },
  search: '',
  router: { push: vi.fn(), refresh: vi.fn() },
  player: null as Player | null,
  api: {
    setToken: vi.fn(),
    restoreSession: vi.fn(),
    analytics: { event: vi.fn() },
    controls: { getControls: vi.fn() },
    queue: { getQueue: vi.fn(), joinQueue: vi.fn(), leaveQueue: vi.fn(), voteQueue: vi.fn() },
    robots: {
      getViewerToken: vi.fn(),
      getPublicViewerToken: vi.fn(),
      verifyRobotAccess: vi.fn(),
      enqueueRobotAction: vi.fn(),
      report: vi.fn(),
    },
    moderation: { moderateRobotUser: vi.fn(), enqueueStaffRobotAction: vi.fn() },
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('next/dynamic', () => ({
  default: () => (props: Player) => {
    mocks.player = props;
    return <div data-testid="player" />;
  },
}));
vi.mock('@/lib/store', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/api', () => ({
  api: mocks.api,
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  },
}));

class FakeSocket {
  static last: FakeSocket;
  static readonly OPEN = 1;
  readyState = 0;
  sent: Array<{ event: string; data: Record<string, unknown> }> = [];
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open(state: Record<string, unknown> = {}) {
    act(() => {
      this.readyState = 1;
      this.onopen?.();
      this.onmessage?.({
        data: JSON.stringify({
          event: 'room:join',
          data: { ok: true, emergencyStop: null, recording: false, turn: null, ...state },
        }),
      });
    });
  }
  receive(event: string, data: Record<string, unknown>) {
    act(() => this.onmessage?.({ data: JSON.stringify({ event, data }) }));
  }
  commands() {
    return this.sent.filter((entry) => entry.event === 'control:command').map((entry) => entry.data['command']);
  }
}

const robot: RobotPublic = {
  ...createRobotPublic({ name: 'Rover One', slug: 'rover-one', status: RobotStatus.ONLINE }),
  metadata: { access: { video: 'ALL', control: 'AUTHENTICATED', chat: 'AUTHENTICATED' } },
} as RobotPublic;
const myTurn = { sessionId: 's', userId: 'me', username: 'me', expiresAt: Date.now() + 60_000 };
const status = () => screen.getByTestId('room-status');

async function openRoom(shown: RobotPublic = robot, joinState: Record<string, unknown> = {}) {
  const view = render(<RobotView robot={shown} />);
  await screen.findByTestId('player');
  FakeSocket.last.open(joinState);
  await waitFor(() => expect(mocks.api.queue.getQueue).toHaveBeenCalled());
  return view;
}

describe('RobotView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.assign(mocks.auth, { accessToken: 'token', userId: 'me', role: 'USER' });
    mocks.search = '';
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    mocks.api.analytics.event.mockResolvedValue(undefined);
    mocks.api.controls.getControls.mockResolvedValue([]);
    mocks.api.queue.getQueue.mockResolvedValue([]);
    mocks.api.queue.joinQueue.mockResolvedValue({});
    mocks.api.queue.leaveQueue.mockResolvedValue({});
    mocks.api.robots.getViewerToken.mockResolvedValue({ token: 't', livekitUrl: 'wss://live' });
    mocks.api.robots.getPublicViewerToken.mockResolvedValue({ token: 'g', livekitUrl: 'wss://live' });
    mocks.api.robots.enqueueRobotAction.mockResolvedValue({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lets guests watch and brings them back to the robot after signing in', async () => {
    Object.assign(mocks.auth, { accessToken: null, userId: null });
    await openRoom();
    expect(mocks.api.robots.getPublicViewerToken).toHaveBeenCalled();
    expect(status()).toHaveTextContent('Sign in to drive this robot.');
    const here = `/robot/${robot.owner.username}/rover-one`;
    expect(screen.getByRole('link', { name: 'Sign in to drive' })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent(`${here}?drive=1`)}`,
    );
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute(
      'href',
      `/login?mode=register&next=${encodeURIComponent(`${here}?drive=1`)}`,
    );
    expect(FakeSocket.last.sent[0]?.data).not.toHaveProperty('signedIn');
    expect(screen.queryByRole('button', { name: 'Emergency stop' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Drive' })).not.toBeInTheDocument();
  });

  it('names the people who watch, yourself first', async () => {
    await openRoom();
    expect(screen.queryByRole('region', { name: 'Watching' })).not.toBeInTheDocument();
    const others = Array.from({ length: 9 }, (_, index) => ({ userId: `u${index}`, username: `viewer${index}` }));
    FakeSocket.last.receive('presence:update', { viewers: [...others, { userId: 'me', username: 'me' }] });
    const names = within(screen.getAllByRole('region', { name: 'Watching' })[0]!)
      .getAllByRole('listitem')
      .map((entry) => entry.textContent);
    expect(names).toEqual(['You', ...others.slice(0, 7).map((entry) => entry.username), 'and 2 more']);
  });

  it('lets everyone share an open robot and only the owner edit it', async () => {
    const view = await openRoom();
    expect(screen.getAllByRole('button', { name: 'Invite friends' })).not.toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'Edit robot' })).not.toBeInTheDocument();
    view.unmount();
    mocks.auth.userId = robot.owner.id;
    await openRoom({ ...robot, visibility: 'PRIVATE', description: null } as RobotPublic);
    expect(screen.queryByRole('button', { name: 'Invite friends' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Edit robot' })[0]).toHaveAttribute('href', `/dashboard?robot=${robot.id}`);
    expect(screen.getByText(/^No description yet/)).toBeInTheDocument();
  });

  it('renews a sign-in that has run out before it enters the room again', async () => {
    await openRoom(robot, { turn: myTurn });
    expect(FakeSocket.last.sent[0]).toMatchObject({ event: 'room:join', data: { signedIn: true } });
    let renewed: (value: boolean) => void = () => undefined;
    mocks.api.restoreSession.mockReturnValue(new Promise((resolve) => (renewed = resolve)));
    const before = FakeSocket.last;
    vi.useFakeTimers();
    try {
      mocks.auth.accessToken = `h.${btoa(JSON.stringify({ exp: 1 }))}.s`;
      FakeSocket.last.receive('presence:update', { viewers: [] });
      act(() => before.onclose?.({ code: 1006 }));
      await act(() => vi.advanceTimersByTimeAsync(1_100));
      expect(mocks.api.restoreSession).toHaveBeenCalledTimes(1);
      expect(FakeSocket.last).toBe(before);
      await act(async () => renewed(true));
      expect(FakeSocket.last).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('only changes the clock when the turn gets longer', async () => {
    await openRoom(robot, { turn: myTurn });
    const arrow = await screen.findByRole('button', { name: 'Forward' });
    fireEvent.pointerDown(arrow);
    FakeSocket.last.receive('queue:turn-start', { ...myTurn, expiresAt: Date.now() + 120_000 });
    expect(status()).toHaveTextContent(/Your turn(2:00|1:59)/);
    expect(FakeSocket.last.commands()).toEqual(['forward']);
    fireEvent.pointerUp(arrow);
    expect(FakeSocket.last.commands()).toEqual(['forward', 'stop']);
  });

  it('says that the room was closed and asks for its new rules', async () => {
    const { rerender } = await openRoom();
    FakeSocket.last.receive('error', { message: 'Room access verification required' });
    expect(await screen.findByText('This room was closed.')).toBeInTheDocument();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);

    mocks.api.robots.verifyRobotAccess.mockRejectedValue(new ApiError('Forbidden', 403));
    rerender(<RobotView robot={{ ...robot, accessMode: RobotAccessMode.ALLOWED_USERS }} />);
    expect(await screen.findByText('Only invited people can enter this room.')).toBeInTheDocument();
  });

  it('tries now and then to enter again while banned', async () => {
    await openRoom();
    vi.useFakeTimers();
    try {
      FakeSocket.last.receive('mod:ban', { userId: 'me', expiresAt: null });
      expect(status()).toHaveTextContent('You are banned from this room.');
      const joins = () => FakeSocket.last.sent.filter(({ event }) => event === 'room:join').length;
      await act(() => vi.advanceTimersByTimeAsync(59_000));
      expect(joins()).toBe(1);
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(joins()).toBe(2);
      FakeSocket.last.receive('room:join', { ok: true });
      expect(status()).toHaveTextContent('Nobody is driving.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the messages of somebody whose chat was removed', async () => {
    await openRoom();
    const said = (userId: string, content: string) => ({ userId, username: userId, content, timestamp: Date.now() });
    FakeSocket.last.receive('chat:message', said('u8', 'hello'));
    FakeSocket.last.receive('chat:message', said('u9', 'rude'));
    await waitFor(() => expect(window.localStorage.getItem(`botparty.chat.${robot.id}`)).toContain('rude'), {
      timeout: 2_000,
    });
    FakeSocket.last.receive('chat:removed', { userId: 'u9' });
    expect(screen.queryByText('rude')).not.toBeInTheDocument();
    const stored = window.localStorage.getItem(`botparty.chat.${robot.id}`);
    expect(stored).toContain('hello');
    expect(stored).not.toContain('rude');
  });

  it('drops a single removed message and keeps the others of that person', async () => {
    await openRoom();
    const now = Date.now();
    const said = (content: string, timestamp: number) => ({ userId: 'u9', username: 'u9', content, timestamp });
    FakeSocket.last.receive('chat:message', said('fine', now - 1_000));
    FakeSocket.last.receive('chat:message', said('rude', now));
    await waitFor(() => expect(window.localStorage.getItem(`botparty.chat.${robot.id}`)).toContain('rude'), {
      timeout: 2_000,
    });
    FakeSocket.last.receive('chat:message-removed', { id: 'm1', userId: 'u9', clientMessageId: null, timestamp: now });
    expect(screen.queryByText('rude')).not.toBeInTheDocument();
    expect(screen.getByText('fine')).toBeInTheDocument();
    const stored = window.localStorage.getItem(`botparty.chat.${robot.id}`);
    expect(stored).toContain('fine');
    expect(stored).not.toContain('rude');
  });

  it('joins the queue once by itself after signing in to drive', async () => {
    mocks.search = 'drive=1';
    await openRoom();
    await waitFor(() => expect(mocks.api.queue.joinQueue).toHaveBeenCalledWith(robot.id, null));
    FakeSocket.last.receive('presence:update', { viewers: [] });
    expect(mocks.api.queue.joinQueue).toHaveBeenCalledTimes(1);
  });

  it('shows the controls during the own turn, holds an arrow and ends clearly', async () => {
    await openRoom();
    expect(status()).toHaveTextContent('Nobody is driving.');
    expect(screen.queryByRole('group', { name: 'Drive' })).not.toBeInTheDocument();

    FakeSocket.last.receive('queue:turn-start', myTurn);
    expect(status()).toHaveTextContent(/Your turn(1:00|0:5\d)/);
    const arrow = within(screen.getByRole('group', { name: 'Drive' })).getByRole('button', { name: 'Forward' });
    fireEvent.pointerDown(arrow);
    fireEvent.pointerUp(arrow);
    expect(FakeSocket.last.commands()).toEqual(['forward', 'stop']);

    FakeSocket.last.receive('queue:turn-end', { userId: 'me' });
    expect(status()).toHaveTextContent('Your turn is over.');
    expect(screen.getByRole('button', { name: 'Drive again' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Drive' })).not.toBeInTheDocument();
  });

  it('holds own movement buttons and delivers the last value of a slider', async () => {
    const button = {
      id: 'arm', label: 'Arm up', command: 'arm_up', hotKey: null, icon: null, color: null,
      cooldownMs: 100, costCredits: 0, access: 'QUEUE_TURN', position: 0,
    };
    const speed = { ...button, id: 'speed', label: 'Speed', command: 'speed', icon: 'widget:s:min=0:max=100:r=n' };
    mocks.api.controls.getControls.mockResolvedValue([button, speed]);
    await openRoom(robot, { turn: myTurn });
    const arm = await screen.findByRole('button', { name: 'Arm up' });
    fireEvent.pointerDown(arm);
    fireEvent.pointerUp(arm);
    expect(FakeSocket.last.commands()).toEqual(['arm_up', 'stop']);

    const slider = screen.getByLabelText('Speed slider');
    for (const value of ['10', '20', '30']) fireEvent.change(slider, { target: { value } });
    const values = () =>
      FakeSocket.last.sent.filter(({ data }) => data['command'] === 'speed').map(({ data }) => data['value']);
    expect(values()).toEqual([10]);
    await waitFor(() => expect(values()).toEqual([10, 30]));

    // Nothing may follow once the turn is over.
    fireEvent.change(slider, { target: { value: '40' } });
    FakeSocket.last.receive('queue:turn-end', { userId: 'me' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(values()).toEqual([10, 30]);
  });

  it('keeps the running turn after a reload', async () => {
    await openRoom(robot, { turn: myTurn });
    expect(status()).toHaveTextContent('Your turn');
    expect(await screen.findByRole('group', { name: 'Drive' })).toBeInTheDocument();
  });

  it('shows who stopped the robot and lets only the owner allow driving again', async () => {
    const view = await openRoom(robot, { turn: myTurn });
    fireEvent.click(await screen.findByRole('button', { name: 'Emergency stop' }));
    expect(FakeSocket.last.sent.at(-1)?.event).toBe('control:emergency-stop');
    FakeSocket.last.receive('robot:emergency-stopped', { robotId: robot.id, by: 'me', at: Date.now() });
    expect(status()).toHaveTextContent('You stopped the robot.');
    expect(screen.queryByRole('button', { name: 'Allow driving again' })).not.toBeInTheDocument();
    view.unmount();

    mocks.auth.userId = robot.owner.id;
    await openRoom(robot, { emergencyStop: { by: 'alice', at: Date.now() } });
    fireEvent.click(screen.getByRole('button', { name: 'Allow driving again' }));
    await waitFor(() =>
      expect(mocks.api.robots.enqueueRobotAction).toHaveBeenCalledWith(robot.id, { type: 'reset_safety' }),
    );
    FakeSocket.last.receive('robot:emergency-reset', { robotId: robot.id });
    expect(status()).toHaveTextContent('Nobody is driving.');
  });

  it('hides the controls when the connection is lost', async () => {
    await openRoom(robot, { turn: myTurn });
    expect(await screen.findByRole('group', { name: 'Drive' })).toBeInTheDocument();
    act(() => FakeSocket.last.onclose?.({ code: 1006 }));
    expect(status()).toHaveTextContent('Connection lost. Reconnecting…');
    expect(screen.queryByRole('group', { name: 'Drive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Emergency stop' })).not.toBeInTheDocument();
  });

  it('says so when the place in line is gone after a lost connection', async () => {
    const me = { userId: 'me', position: 2, user: { username: 'me' } };
    mocks.api.queue.getQueue.mockResolvedValue([me]);
    await openRoom();
    await waitFor(() => expect(status()).toHaveTextContent('Keep this page open to keep your place.'));

    vi.useFakeTimers();
    try {
      act(() => FakeSocket.last.onclose?.({ code: 1006 }));
      mocks.api.queue.getQueue.mockResolvedValue([]);
      await act(() => vi.advanceTimersByTimeAsync(1_100));
      FakeSocket.last.open();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(status()).toHaveTextContent('You lost your place because the connection was gone for too long.');
    } finally {
      vi.useRealTimers();
    }
    mocks.api.queue.getQueue.mockResolvedValue([me]);
    fireEvent.click(screen.getByRole('button', { name: 'Get in line' }));
    await waitFor(() => expect(status()).not.toHaveTextContent('You lost your place'));
  });

  it('keeps the screen on, names the turn in the tab and offers a notification while waiting', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ release });
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    const requestPermission = vi.fn().mockResolvedValue('granted');
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    document.title = 'Rover One';
    try {
      mocks.api.queue.getQueue.mockResolvedValue([{ userId: 'me', position: 1, user: { username: 'me' } }]);
      const view = await openRoom();
      fireEvent.click(await screen.findByRole('button', { name: 'Notify me when it is my turn' }));
      expect(requestPermission).toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('button', { name: /Notify me/ })).not.toBeInTheDocument());
      expect(request).toHaveBeenCalledWith('screen');
      expect(document.title).toBe('You are next - Rover One');
      FakeSocket.last.receive('queue:turn-start', myTurn);
      expect(document.title).toBe('Your turn - Rover One');
      view.unmount();
      expect(document.title).toBe('Rover One');
      expect(release).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'wakeLock');
    }
  });

  it('asks for the password first and loads the video and the controls afterwards', async () => {
    const locked = { ...robot, accessMode: RobotAccessMode.PASSWORD };
    mocks.api.robots.verifyRobotAccess
      .mockRejectedValueOnce(new ApiError('Invalid room password', 403))
      .mockResolvedValueOnce({ token: 'grant' });
    render(<RobotView robot={locked} />);
    const field = await screen.findByLabelText('Room password');
    expect(screen.queryByRole('region', { name: 'Chat' })).not.toBeInTheDocument();
    expect(mocks.api.controls.getControls).not.toHaveBeenCalled();
    expect(mocks.api.robots.getViewerToken).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password.');
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    await waitFor(() => expect(mocks.api.controls.getControls).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText('Room password')).not.toBeInTheDocument();
    expect(await screen.findByTestId('player')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Chat' })).toBeInTheDocument();
  });

  it('finishes the check for invited people', async () => {
    mocks.api.robots.verifyRobotAccess.mockResolvedValue({ token: 'grant' });
    const invited = { ...robot, accessMode: RobotAccessMode.ALLOWED_USERS };
    const view = await openRoom(invited);
    expect(status()).toHaveTextContent('Nobody is driving.');
    expect(mocks.api.robots.verifyRobotAccess).toHaveBeenCalledTimes(1);
    view.unmount();

    window.sessionStorage.clear();
    mocks.api.robots.verifyRobotAccess.mockRejectedValue(new ApiError('Not on the list', 403));
    render(<RobotView robot={invited} />);
    await waitFor(() => expect(status()).toHaveTextContent('Only invited people can enter this room.'));
  });

  it('keeps retrying the video and does not fight with a second tab', async () => {
    vi.useFakeTimers();
    const pass = async (seconds: number) => {
      for (let step = 0; step < seconds * 2; step += 1) {
        await act(() => vi.advanceTimersByTimeAsync(500));
      }
    };
    try {
      mocks.api.robots.getViewerToken.mockRejectedValue(new Error('down'));
      mocks.api.robots.getPublicViewerToken.mockRejectedValue(new Error('down'));
      render(<RobotView robot={robot} />);
      await pass(10);
      expect(mocks.api.robots.getPublicViewerToken.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(screen.getByText('No video from the robot. Retrying…')).toBeInTheDocument();

      mocks.api.robots.getViewerToken.mockResolvedValue({ token: 't', livekitUrl: 'wss://live' });
      await pass(30);
      act(() => mocks.player?.onPlaying());
      expect(screen.queryByText('No video from the robot. Retrying…')).not.toBeInTheDocument();

      const calls = mocks.api.robots.getViewerToken.mock.calls.length;
      act(() => mocks.player?.onOpenElsewhere());
      await pass(60);
      expect(mocks.api.robots.getViewerToken).toHaveBeenCalledTimes(calls);
      fireEvent.click(screen.getByRole('button', { name: 'Watch here' }));
      await pass(1);
      expect(mocks.api.robots.getViewerToken).toHaveBeenCalledTimes(calls + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells everyone when the session is recorded', async () => {
    await openRoom();
    expect(screen.queryByText(/This session is recorded/)).not.toBeInTheDocument();
    FakeSocket.last.receive('robot:recording', { robotId: robot.id, active: true });
    expect(screen.getByText('This session is recorded.')).toBeInTheDocument();
  });

  it('asks before banning and reports a chat message with its text', async () => {
    mocks.auth.role = 'MOD';
    mocks.api.moderation.moderateRobotUser.mockResolvedValue({});
    mocks.api.robots.report.mockResolvedValue({ id: 'r1' });
    await openRoom();
    FakeSocket.last.receive('chat:message', { userId: 'u9', username: 'mallory', content: 'rude', timestamp: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Options for mallory' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ban…' }));
    expect(mocks.api.moderation.moderateRobotUser).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Ban' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.api.moderation.moderateRobotUser).toHaveBeenCalledWith(
      robot.id,
      expect.objectContaining({ targetUserId: 'u9', action: 'BAN' }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Options for mallory' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Thank you. We will look at it.')).toBeInTheDocument();
    expect(mocks.api.robots.report).toHaveBeenCalledWith({
      robotId: robot.id,
      userId: 'u9',
      reason: 'Spam',
      details: 'mallory: "rude"',
    });
  });
});
