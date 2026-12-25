import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  METRICS,
  addPoint,
  comparePoints,
  describeConnection,
  describeFreezes,
  linesOf,
  readSample,
  scaleTop,
} from './stream-stats';
import { StreamStatsPanel } from './stream-stats-panel';

const report = (seconds: number, video: object = {}) =>
  new Map<string, unknown>([
    ['v', {
      type: 'inbound-rtp', kind: 'video', timestamp: seconds * 1000, transportId: 't', codecId: 'c',
      bytesReceived: seconds * 250_000, framesDecoded: seconds * 30, packetsReceived: seconds * 198,
      packetsLost: seconds * 2, jitterBufferDelay: seconds * 0.6, jitterBufferEmittedCount: seconds * 30,
      frameWidth: 1280, frameHeight: 720, ...video,
    }],
    ['c', { type: 'codec', mimeType: 'video/H264' }],
    ['t', { type: 'transport', selectedCandidatePairId: 'used' }],
    ['old', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 9 }],
    ['used', { type: 'candidate-pair', currentRoundTripTime: 0.0382, localCandidateId: 'l' }],
    ['l', { type: 'local-candidate', protocol: 'udp' }],
  ]);
const sample = (...args: Parameters<typeof report>) => readSample(report(...args))!;

afterEach(() => void vi.useRealTimers());

test('compares two samples', () => {
  const point = comparePoints(sample(10), sample(12))!;
  expect(point).toMatchObject({ at: 12_000, fps: 30, bitrate: 2_000_000, lost: 1 });
  expect(point.buffer).toBeCloseTo(20);
  expect(METRICS.bitrate.format(point.bitrate)).toBe('2.0 Mbit/s');
  expect(describeConnection(sample(12))).toBe('1280×720, H264, UDP, Ping 38 ms');
});

test('shows a frozen picture as zero and leaves out what the browser does not say', () => {
  const frozen = new Map([['v', { ...(report(10).get('v') as object), timestamp: 11_000, packetsLost: 5 }]]);
  const now = readSample(frozen)!;
  expect(comparePoints(sample(10), now)).toEqual({ at: 11_000, fps: 0, bitrate: 0, buffer: null, lost: 0 });
  expect(describeConnection(now)).toBe('1280×720');
  expect(describeFreezes(sample(10), now)).toBeNull();
  expect(comparePoints(sample(10), sample(10))).toBeNull();
  expect(readSample(new Map())).toBeNull();
});

test('counts frozen pictures since the stats were opened', () => {
  const first = sample(1, { freezeCount: 2, totalFreezesDuration: 5 });
  expect(describeFreezes(first, first)).toBe('Not frozen so far');
  expect(describeFreezes(first, sample(9, { freezeCount: 3, totalFreezesDuration: 7.5 }))).toBe('Frozen once, 2.5 s in total');
  expect(describeFreezes(first, sample(9, { freezeCount: 4, totalFreezesDuration: 8 }))).toBe('Frozen 2 times, 3.0 s in total');
});

test('keeps two minutes, leaves gaps and uses round scales', () => {
  const at = (seconds: number, buffer: number | null = 20) => ({ at: seconds * 1000, fps: 30, bitrate: 3_200_000, buffer, lost: 0 });
  const points = [at(0), at(1), at(119, null), at(121)].reduce(addPoint, []);
  expect(points.map((point) => point.at)).toEqual([1_000, 119_000, 121_000]);
  expect(linesOf('buffer', points)).toEqual([[[120, 20]], [[0, 20]]]);
  expect(scaleTop('fps', points)).toBe(30);
  expect(scaleTop('bitrate', points)).toBe(4_000_000);
  expect(scaleTop('lost', points)).toBe(5);
});

test('finds the connection in Firefox', () => {
  const firefox = report(1);
  firefox.delete('t');
  firefox.set('used', { type: 'candidate-pair', selected: true, currentRoundTripTime: 0.02 });
  expect(readSample(firefox)?.pingMs).toBe(20);
});

test('measures once a second and stops when it is closed', async () => {
  vi.useFakeTimers();
  let seconds = 0;
  const getRTCStatsReport = vi.fn(async () => report((seconds += 1)) as unknown as RTCStatsReport);
  const view = render(<StreamStatsPanel track={{ getRTCStatsReport }} />);
  expect(screen.getByText('Measuring…')).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(screen.getByText('30 fps')).toBeInTheDocument();
  expect(screen.getByText('1280×720, H264, UDP, Ping 38 ms')).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  const graph = screen.getByRole('img', { name: 'Frames in the last two minutes, from 30 fps to 30 fps' });
  vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 120 } as DOMRect);
  fireEvent(graph, new MouseEvent('pointermove', { bubbles: true, clientX: 117 }));
  expect(screen.getByText('3 s ago')).toBeInTheDocument();
  view.unmount();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(getRTCStatsReport).toHaveBeenCalledTimes(6);
});
