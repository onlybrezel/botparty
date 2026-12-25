'use client';

import { useEffect, useState, type PointerEvent } from 'react';
import type { RemoteVideoTrack } from 'livekit-client';
import {
  HISTORY_SECONDS,
  METRICS,
  addPoint,
  comparePoints,
  describeConnection,
  describeFreezes,
  linesOf,
  readSample,
  scaleTop,
  type Metric,
  type Point,
  type Sample,
} from './stream-stats';

const EVERY_MS = 1_000;
const HEIGHT = 100;

/** Give it the track as key: numbers of two cameras do not belong together. */
export function StreamStatsPanel({ track }: { track: Pick<RemoteVideoTrack, 'getRTCStatsReport'> | undefined }) {
  const [points, setPoints] = useState<Point[]>([]);
  const [ends, setEnds] = useState<{ first: Sample; now: Sample } | null>(null);
  const [pointedAgo, setPointedAgo] = useState<number | null>(null);
  useEffect(() => {
    if (!track) return;
    let stopped = false;
    let before: Sample | null = null;
    let timer: number | undefined;
    const measure = async () => {
      const report = await track.getRTCStatsReport().catch(() => undefined);
      if (stopped) return;
      const now = report ? readSample(report as unknown as ReadonlyMap<string, unknown>) : null;
      const point = before && now ? comparePoints(before, now) : null;
      if (now) setEnds((current) => ({ first: current?.first ?? now, now }));
      if (point) setPoints((current) => addPoint(current, point));
      before = now;
      timer = window.setTimeout(() => void measure(), EVERY_MS);
    };
    void measure();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [track]);

  const last = points.at(-1);
  const agoOf = (point: Point) => (last ? (last.at - point.at) / 1000 : 0);
  // The pointer marks the same moment in all graphs.
  const shown =
    pointedAgo === null
      ? last
      : points.reduce<Point | undefined>(
          (best, point) =>
            !best || Math.abs(agoOf(point) - pointedAgo) < Math.abs(agoOf(best) - pointedAgo) ? point : best,
          undefined,
        );
  const markedAgo = pointedAgo !== null && shown ? agoOf(shown) : null;
  const freezes = ends && describeFreezes(ends.first, ends.now);

  return (
    <div
      role="group"
      aria-label="Stream stats"
      className="pointer-events-none absolute left-2 top-[var(--stream-stats-top,0.5rem)] z-10 w-[min(21rem,calc(66.6%-1.25rem))] rounded-lg bg-black/80 p-2 text-[11px] leading-4 tabular-nums text-white"
    >
      {ends && shown ? (
        <>
          <div
            className="pointer-events-auto grid grid-cols-2 gap-x-3 gap-y-1"
            onPointerLeave={() => setPointedAgo(null)}
          >
            {(Object.keys(METRICS) as Metric[]).map((metric) => (
              <Graph
                key={metric}
                metric={metric}
                points={points}
                value={shown[metric]}
                markedAgo={markedAgo}
                onPoint={setPointedAgo}
              />
            ))}
          </div>
          <p className="mt-1 truncate text-zinc-300">
            {markedAgo === null ? describeConnection(ends.now) : `${Math.round(markedAgo)} s ago`}
          </p>
          {freezes ? <p className="truncate text-zinc-300">{freezes}</p> : null}
        </>
      ) : (
        <p>Measuring…</p>
      )}
    </div>
  );
}

function Graph({
  metric,
  points,
  value,
  markedAgo,
  onPoint,
}: {
  metric: Metric;
  points: Point[];
  value: number | null;
  markedAgo: number | null;
  onPoint: (ago: number) => void;
}) {
  const { label, format } = METRICS[metric];
  const top = scaleTop(metric, points);
  const lines = linesOf(metric, points).map((line) =>
    line.map(([ago, amount]) => [HISTORY_SECONDS - ago, HEIGHT - (amount / top) * HEIGHT] as const),
  );
  const values = points.map((point) => point[metric]).filter((entry) => entry !== null);
  const range = values.length > 0 ? `, from ${format(Math.min(...values))} to ${format(Math.max(...values))}` : '';
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) onPoint((1 - (event.clientX - box.left) / box.width) * HISTORY_SECONDS);
  };
  return (
    <div className="min-w-0">
      <div className="flex justify-between gap-1 whitespace-nowrap">
        <span className="text-zinc-300">{label}</span>
        <span className="font-semibold">{value === null ? '–' : format(value)}</span>
      </div>
      <svg
        role="img"
        aria-label={`${label} in the last two minutes${range}`}
        viewBox={`0 0 ${HISTORY_SECONDS} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-6 w-full touch-pan-y overflow-visible sm:[@media(min-height:30rem)]:h-9"
        onPointerDown={point}
        onPointerMove={point}
      >
        <rect width={HISTORY_SECONDS} height={HEIGHT} fill="transparent" />
        {[0, HEIGHT].map((y) => (
          <path key={y} d={`M0 ${y}H${HISTORY_SECONDS}`} className="stroke-white/20" vectorEffect="non-scaling-stroke" />
        ))}
        {lines.map((line) => {
          const path = line.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L');
          return (
            <g key={line[0]![0]}>
              <path d={`M${line[0]![0]} ${HEIGHT}L${path}V${HEIGHT}Z`} fill="#a68bff" fillOpacity={0.15} />
              <path
                d={`M${path}`}
                fill="none"
                stroke="#a68bff"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
        {markedAgo === null ? null : (
          <path
            d={`M${HISTORY_SECONDS - markedAgo} 0V${HEIGHT}`}
            className="stroke-white"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="hidden justify-between text-[10px] leading-3 text-zinc-400 sm:[@media(min-height:30rem)]:flex">
        <span>2 min ago</span>
        <span>Top {format(top)}</span>
      </div>
    </div>
  );
}
