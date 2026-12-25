import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { describeStats, readSample } from './stream-stats';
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

test('describes the time between two samples', () => {
  expect(describeStats(sample(10), sample(12))).toEqual([
    '1280×720, 30 fps, 2.0 Mbit/s',
    'Ping 38 ms, Buffer 20 ms',
    'Lost 1.0%, H264, UDP',
  ]);
});

test('shows a frozen picture as zero and leaves out what the browser does not say', () => {
  const frozen = new Map([['v', { ...(report(10).get('v') as object), timestamp: 11_000, packetsLost: 5 }]]);
  expect(describeStats(sample(10), readSample(frozen)!)).toEqual(['1280×720, 0 fps, 0 kbit/s', 'Lost 0.0%']);
  expect(describeStats(sample(10), sample(10))).toEqual([]);
  expect(readSample(new Map())).toBeNull();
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
  expect(screen.getByText('1280×720, 30 fps, 2.0 Mbit/s')).toBeInTheDocument();
  view.unmount();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(getRTCStatsReport).toHaveBeenCalledTimes(2);
});
