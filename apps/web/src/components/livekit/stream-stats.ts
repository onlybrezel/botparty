export type Sample = {
  at: number;
  bytes: number;
  frames: number;
  received: number;
  lost: number;
  bufferDelay: number;
  bufferFrames: number;
  width?: number;
  height?: number;
  codec?: string;
  protocol?: string;
  pingMs?: number;
  freezes?: number;
  frozenSeconds?: number;
};

// Browsers leave some of it out, so nothing here is certain.
type Field =
  | 'type' | 'kind' | 'mediaType' | 'timestamp' | 'transportId' | 'codecId' | 'mimeType' | 'protocol'
  | 'selectedCandidatePairId' | 'selected' | 'nominated' | 'state' | 'currentRoundTripTime' | 'localCandidateId'
  | 'bytesReceived' | 'framesDecoded' | 'packetsReceived' | 'packetsLost' | 'jitterBufferDelay'
  | 'jitterBufferEmittedCount' | 'frameWidth' | 'frameHeight' | 'freezeCount'
  | 'totalFreezesDuration';
type Entry = Partial<Record<Field, unknown>>;
const count = (value: unknown) => (typeof value === 'number' ? value : 0);
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/** Reads what the browser knows about one received video. */
export function readSample(report: ReadonlyMap<string, unknown>): Sample | null {
  const entries = [...report.values()] as Entry[];
  const video = entries.find((entry) => entry.type === 'inbound-rtp' && (entry.kind ?? entry.mediaType) === 'video');
  if (!video) return null;
  const get = (id: unknown) => (typeof id === 'string' ? (report.get(id) as Entry | undefined) : undefined);
  // Firefox has no transport entry and marks the pair in use instead.
  const pairs = entries.filter((entry) => entry.type === 'candidate-pair');
  const pair =
    get(get(video.transportId)?.selectedCandidatePairId)
    ?? pairs.find((entry) => entry.selected === true)
    ?? pairs.find((entry) => entry.nominated === true && entry.state === 'succeeded');
  const ping = pair?.currentRoundTripTime;
  const width = count(video.frameWidth);
  const height = count(video.frameHeight);
  const codec = text(get(video.codecId)?.mimeType)?.replace(/^video\//i, '');
  const protocol = text(get(pair?.localCandidateId)?.protocol)?.toUpperCase();
  return {
    at: count(video.timestamp),
    bytes: count(video.bytesReceived),
    frames: count(video.framesDecoded),
    received: count(video.packetsReceived),
    lost: count(video.packetsLost),
    bufferDelay: count(video.jitterBufferDelay),
    bufferFrames: count(video.jitterBufferEmittedCount),
    ...(width && height ? { width, height } : {}),
    ...(codec ? { codec } : {}),
    ...(protocol ? { protocol } : {}),
    ...(typeof ping === 'number' ? { pingMs: ping * 1000 } : {}),
    ...(typeof video.freezeCount === 'number'
      ? { freezes: video.freezeCount, frozenSeconds: count(video.totalFreezesDuration) }
      : {}),
  };
}

/** How far back the graphs go. */
export const HISTORY_SECONDS = 120;

export type Point = { at: number; fps: number; bitrate: number; buffer: number | null; lost: number };
export type Metric = Exclude<keyof Point, 'at'>;

/** What happened between two samples, per second. */
export function comparePoints(before: Sample, now: Sample): Point | null {
  const seconds = (now.at - before.at) / 1000;
  if (seconds <= 0) return null;
  // Late packets can lower the number of lost ones again.
  const lost = Math.max(0, now.lost - before.lost);
  const packets = Math.max(0, now.received - before.received) + lost;
  const bufferFrames = now.bufferFrames - before.bufferFrames;
  return {
    at: now.at,
    fps: Math.max(0, now.frames - before.frames) / seconds,
    bitrate: (Math.max(0, now.bytes - before.bytes) * 8) / seconds,
    buffer: bufferFrames > 0 ? ((now.bufferDelay - before.bufferDelay) / bufferFrames) * 1000 : null,
    lost: packets > 0 ? (lost / packets) * 100 : 0,
  };
}

export const addPoint = (points: Point[], point: Point) =>
  [...points, point].filter((entry) => entry.at >= point.at - HISTORY_SECONDS * 1000);

export const METRICS: Record<Metric, { label: string; smallestTop: number; format: (value: number) => string }> = {
  fps: { label: 'Frames', smallestTop: 30, format: (value) => `${Math.round(value)} fps` },
  bitrate: {
    label: 'Bitrate',
    smallestTop: 1_000_000,
    format: (value) =>
      value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)} Mbit/s` : `${Math.round(value / 1000)} kbit/s`,
  },
  buffer: { label: 'Buffer', smallestTop: 100, format: (value) => `${Math.round(value)} ms` },
  lost: { label: 'Lost', smallestTop: 5, format: (value) => `${value.toFixed(1)}%` },
};

/** The top of the scale: a round number above everything shown. */
export function scaleTop(metric: Metric, points: Point[]) {
  const highest = Math.max(METRICS[metric].smallestTop, ...points.map((point) => point[metric] ?? 0));
  const power = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 3, 4, 5, 10].map((step) => step * power).find((top) => top >= highest * 0.999) ?? highest;
}

/** Connected stretches of [seconds ago, value]. A second without a value leaves a gap. */
export function linesOf(metric: Metric, points: Point[]) {
  const end = points.at(-1)?.at ?? 0;
  const lines: [number, number][][] = [[]];
  for (const point of points) {
    const value = point[metric];
    if (value === null) lines.push([]);
    else lines.at(-1)!.push([(end - point.at) / 1000, value]);
  }
  return lines.filter((line) => line.length > 0);
}

export function describeConnection(now: Sample) {
  return [
    now.width && now.height ? `${now.width}×${now.height}` : null,
    now.codec,
    now.protocol,
    now.pingMs === undefined ? null : `Ping ${Math.round(now.pingMs)} ms`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** Null when the browser does not count frozen pictures. */
export function describeFreezes(first: Sample, now: Sample) {
  if (first.freezes === undefined || now.freezes === undefined) return null;
  const times = Math.max(0, now.freezes - first.freezes);
  if (times === 0) return 'Not frozen so far';
  const seconds = Math.max(0, (now.frozenSeconds ?? 0) - (first.frozenSeconds ?? 0));
  return `Frozen ${times === 1 ? 'once' : `${times} times`}, ${seconds.toFixed(1)} s in total`;
}
