'use client';

import { useEffect, useState } from 'react';
import type { RemoteVideoTrack } from 'livekit-client';
import { describeStats, readSample, type Sample } from './stream-stats';

const EVERY_MS = 1_000;

/** Give it the track as key: numbers of two cameras do not belong together. */
export function StreamStatsPanel({ track }: { track: Pick<RemoteVideoTrack, 'getRTCStatsReport'> | undefined }) {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    if (!track) return;
    let stopped = false;
    let before: Sample | null = null;
    let timer: number | undefined;
    const measure = async () => {
      const report = await track.getRTCStatsReport().catch(() => undefined);
      if (stopped) return;
      const now = report ? readSample(report as unknown as ReadonlyMap<string, unknown>) : null;
      if (before && now) {
        const next = describeStats(before, now);
        if (next.length > 0) setLines(next);
      }
      before = now;
      timer = window.setTimeout(() => void measure(), EVERY_MS);
    };
    void measure();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [track]);

  return (
    <div
      role="group"
      aria-label="Stream stats"
      className="pointer-events-none absolute left-2 top-[var(--stream-stats-top,0.5rem)] z-10 rounded-lg bg-black/70 px-2 py-1 text-xs leading-4 tabular-nums text-white"
    >
      {lines.length > 0 ? lines.map((line, index) => <p key={index}>{line}</p>) : <p>Measuring…</p>}
    </div>
  );
}
