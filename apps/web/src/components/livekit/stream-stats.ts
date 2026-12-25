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
};

// Browsers leave some of it out, so nothing here is certain.
type Field =
  | 'type' | 'kind' | 'mediaType' | 'timestamp' | 'transportId' | 'codecId' | 'mimeType' | 'protocol'
  | 'selectedCandidatePairId' | 'selected' | 'nominated' | 'state' | 'currentRoundTripTime' | 'localCandidateId'
  | 'bytesReceived' | 'framesDecoded' | 'packetsReceived' | 'packetsLost' | 'jitterBufferDelay'
  | 'jitterBufferEmittedCount' | 'frameWidth' | 'frameHeight';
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
  };
}

function bitrate(bitsPerSecond: number) {
  return bitsPerSecond >= 1_000_000
    ? `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbit/s`
    : `${Math.round(bitsPerSecond / 1000)} kbit/s`;
}

/** The lines on the video. Everything per second comes from the time between two samples. */
export function describeStats(before: Sample, now: Sample): string[] {
  const seconds = (now.at - before.at) / 1000;
  if (seconds <= 0) return [];
  // Late packets can lower the number of lost ones again.
  const lost = Math.max(0, now.lost - before.lost);
  const packets = Math.max(0, now.received - before.received) + lost;
  const bufferFrames = now.bufferFrames - before.bufferFrames;
  const picture = [
    now.width && now.height ? `${now.width}×${now.height}` : null,
    `${Math.round(Math.max(0, now.frames - before.frames) / seconds)} fps`,
    bitrate((Math.max(0, now.bytes - before.bytes) * 8) / seconds),
  ];
  const delay = [
    now.pingMs === undefined ? null : `Ping ${Math.round(now.pingMs)} ms`,
    bufferFrames > 0 ? `Buffer ${Math.round(((now.bufferDelay - before.bufferDelay) / bufferFrames) * 1000)} ms` : null,
  ];
  const connection = [
    `Lost ${packets > 0 ? ((lost / packets) * 100).toFixed(1) : '0.0'}%`,
    now.codec ?? null,
    now.protocol ?? null,
  ];
  return [picture, delay, connection]
    .map((line) => line.filter((part) => part !== null).join(', '))
    .filter(Boolean);
}
