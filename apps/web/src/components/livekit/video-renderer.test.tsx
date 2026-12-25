import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { VideoRenderer } from './video-renderer';

const mocks = vi.hoisted(() => ({
  tracks: [] as unknown[],
  people: [] as { identity: string }[],
  onPlayback: () => undefined as void,
  room: {
    canPlaybackVideo: true,
    startAudio: () => Promise.resolve(),
    startVideo: vi.fn(() => Promise.resolve()),
    on: (_event: string, listener: () => void) => {
      mocks.onPlayback = listener;
    },
    off: () => undefined,
  },
}));

vi.mock('@livekit/components-react', () => ({
  useRoomContext: () => mocks.room,
  useRemoteParticipants: () => mocks.people,
  // The real one can return a new list for every render.
  useTracks: () => [...mocks.tracks],
  VideoTrack: ({ trackRef, onPlaying }: { trackRef: { publication: { trackSid: string } }; onPlaying: () => void }) => (
    <video data-testid={trackRef.publication.trackSid} onPlaying={onPlaying} />
  ),
}));

const track = (trackSid: string, trackName: string) => ({
  participant: { identity: 'robot' },
  publication: { trackSid, trackName, isSubscribed: true, setSubscribed: vi.fn(), setVideoQuality: vi.fn() },
});

const onPlaying = vi.fn();
const onVideoLost = vi.fn();
const front = track('front', 'camera');
const rear = track('rear', 'camera.rear');

const player = () => (
  <VideoRenderer
    streamConfig={null}
    isMuted={false}
    onToggleMuted={() => undefined}
    onPlaying={onPlaying}
    onVideoLost={onVideoLost}
    isFullscreen={false}
  />
);
let view: ReturnType<typeof render>;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.tracks = [front, rear];
  mocks.people = [];
  mocks.room.canPlaybackVideo = true;
  view = render(player());
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

test('keeps the working camera when the other one shows nothing', () => {
  fireEvent.playing(screen.getByTestId('rear'));
  expect(onPlaying).toHaveBeenCalled();
  expect(screen.getByText('Loading video…')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(7_000));
  expect(screen.getByText('No picture from Front. Retrying…')).toBeInTheDocument();

  act(() => vi.advanceTimersByTime(20_000));
  expect(onVideoLost).not.toHaveBeenCalled();
  expect(front.publication.setSubscribed.mock.calls.slice(0, 2)).toEqual([[false], [true]]);
  expect(rear.publication.setSubscribed).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Rear' }));
  expect(screen.queryByText(/No picture|Loading/)).not.toBeInTheDocument();
});

test('says that the cameras of a paused robot are waking up', () => {
  mocks.tracks = [];
  mocks.people = [{ identity: 'user-anna' }];
  view.rerender(player());
  expect(screen.getByText('Loading video…')).toBeInTheDocument();
  mocks.people = [{ identity: 'user-anna' }, { identity: 'robot-1' }];
  view.rerender(player());
  expect(screen.getByText('Waking up the camera…')).toBeInTheDocument();
  // The small camera is first. Until the large picture is there, the text stays the same.
  mocks.tracks = [front, rear];
  view.rerender(player());
  fireEvent.playing(screen.getByTestId('rear'));
  expect(screen.getByText('Waking up the camera…')).toBeInTheDocument();
  fireEvent.playing(screen.getByTestId('front'));
  expect(screen.queryByText(/Waking|Loading|No picture/)).not.toBeInTheDocument();
});

test('asks for a new connection when no camera shows anything', () => {
  act(() => vi.advanceTimersByTime(16_000));
  expect(onVideoLost).toHaveBeenCalledTimes(1);
  expect(front.publication.setSubscribed).not.toHaveBeenCalled();
});

test('waits for a tap when the browser does not start the picture', () => {
  const allow = (allowed: boolean) =>
    act(() => {
      mocks.room.canPlaybackVideo = allowed;
      mocks.onPlayback();
    });
  allow(false);
  act(() => vi.advanceTimersByTime(60_000));
  expect(onVideoLost).not.toHaveBeenCalled();
  expect(screen.queryByText('Loading video…')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tap to play' })).toBeInTheDocument();
  // Any touch will do.
  fireEvent.touchEnd(document.body);
  expect(mocks.room.startVideo).toHaveBeenCalledTimes(1);
  allow(true);
  expect(screen.queryByRole('button', { name: 'Tap to play' })).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(16_000));
  expect(onVideoLost).toHaveBeenCalledTimes(1);
});

test('settles after rendering instead of updating forever', () => {
  // An endless update keeps Safari from ever opening the next page.
  const { setVideoQuality } = front.publication;
  setVideoQuality.mockClear();
  act(() => vi.advanceTimersByTime(1_000));
  expect(setVideoQuality).not.toHaveBeenCalled();
});

test('shows the stream stats on request and remembers it', () => {
  fireEvent.playing(screen.getByTestId('front'));
  expect(screen.queryByRole('group', { name: 'Stream stats' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Stream stats' }));
  expect(screen.getByRole('group', { name: 'Stream stats' })).toBeInTheDocument();
  view.unmount();
  view = render(player());
  fireEvent.playing(screen.getByTestId('front'));
  expect(screen.getByRole('group', { name: 'Stream stats' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Stream stats' }));
  expect(screen.queryByRole('group', { name: 'Stream stats' })).not.toBeInTheDocument();
});
