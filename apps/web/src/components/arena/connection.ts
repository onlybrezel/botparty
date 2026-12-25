import {
  ARENA,
  ARENA_VERSION,
  decodeArenaSnapshot,
  encodeArenaInput,
  type ArenaClientMessage,
  type ArenaInput,
  type ArenaServerMessage,
  type ArenaSnapshot,
} from '@botparty/shared/arena';

/** How far the picture lags behind the server, so there is always a next state to move towards. */
const DELAY_SECONDS = 0.07;
const INPUT_INTERVAL_MS = 1000 / 60;
const KEEP_ALIVE_MS = 250;
/** Snapshots kept for the replay, about ten seconds. */
const HISTORY = 10 * ARENA.snapshotRate;
const RELOADED_KEY = 'botparty.arena.reloaded';

/** After an update of the server the page is too old for it. Loads the new one, but only once. */
function reloadOutdatedPage(): void {
  try {
    if (window.sessionStorage.getItem(RELOADED_KEY) === String(ARENA_VERSION)) return;
    window.sessionStorage.setItem(RELOADED_KEY, String(ARENA_VERSION));
    window.location.reload();
  } catch {
    // Without storage the page could reload forever.
  }
}

export function arenaUrl(): string {
  const configured = process.env['NEXT_PUBLIC_ARENA_WS_URL'];
  if (configured) return configured;
  const { protocol, host, hostname } = window.location;
  if (process.env['NODE_ENV'] !== 'production') return `ws://${hostname}:4177/arena/ws`;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/arena/ws`;
}

export interface ArenaFrame {
  from: ArenaSnapshot;
  to: ArenaSnapshot;
  mix: number;
}

export class ArenaConnection {
  onMessage: (message: ArenaServerMessage) => void = () => undefined;
  onOnline: (online: boolean) => void = () => undefined;
  private socket: WebSocket | null = null;
  private snapshots: ArenaSnapshot[] = [];
  private history: ArenaSnapshot[] = [];
  private clockOffset: number | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private closed = false;
  private lastInput = '';
  private lastSent = 0;
  /** The match to come back to after a lost connection. */
  private match: string | null;

  constructor(
    private readonly url: string,
    /** Asked before each connection, a ticket is only valid for a minute. */
    private readonly getTicket: () => Promise<string | null>,
    match: string | null,
  ) {
    this.match = match;
    void this.open();
  }

  /** Comes back under another name, after signing in or out. */
  reopen(): void {
    this.attempts = -1;
    this.socket?.close();
  }

  send(message: ArenaClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  sendInput(input: ArenaInput): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    const bytes = encodeArenaInput(input);
    const key = bytes.join();
    if (now - this.lastSent < (key === this.lastInput ? KEEP_ALIVE_MS : INPUT_INTERVAL_MS)) return;
    this.lastInput = key;
    this.lastSent = now;
    this.socket.send(bytes);
  }

  /** Lets go of everything, at once. */
  releaseInput(): void {
    this.lastSent = 0;
    this.sendInput({ throttle: 0, steer: 0, jump: false, boost: false, use: false });
  }

  get latest(): ArenaSnapshot | undefined {
    return this.snapshots.at(-1);
  }

  /** The two states around the moment that is shown right now. */
  frame(): ArenaFrame | null {
    if (this.clockOffset === null) return null;
    const tick = (performance.now() / 1000 - this.clockOffset - DELAY_SECONDS) * ARENA.tickRate;
    while (this.snapshots.length > 2 && (this.snapshots[1]?.tick ?? Infinity) <= tick) this.snapshots.shift();
    const [from, to = from] = this.snapshots;
    if (!from || !to) return null;
    const span = to.tick - from.tick;
    return { from, to, mix: span > 0 ? Math.max(0, Math.min(1.5, (tick - from.tick) / span)) : 1 };
  }

  /** The two states around an earlier moment, or null when it is not known. */
  past(tick: number): ArenaFrame | null {
    const next = this.history.findIndex((entry) => entry.tick > tick);
    const [from, to] = [this.history[next - 1], this.history[next]];
    return from && to ? { from, to, mix: (tick - from.tick) / (to.tick - from.tick) } : null;
  }

  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    this.socket?.close();
  }

  private async open(): Promise<void> {
    const ticket = await this.getTicket().catch(() => null);
    if (this.closed) return;
    const url = new URL(this.url);
    if (this.match) url.searchParams.set('match', this.match);
    if (ticket) url.searchParams.set('ticket', ticket);
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.forget();
      this.onOnline(true);
    };
    socket.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (typeof event.data === 'string') {
        const message = JSON.parse(event.data) as ArenaServerMessage;
        if (message.t === 'welcome') {
          this.forget();
          this.match = String(message.room);
          if (message.version !== ARENA_VERSION) reloadOutdatedPage();
        }
        this.onMessage(message);
        return;
      }
      const snapshot = decodeArenaSnapshot(event.data);
      if (snapshot) this.keep(snapshot);
    };
    socket.onclose = () => {
      if (this.closed) return;
      this.onOnline(false);
      this.attempts += 1;
      this.retry = setTimeout(() => void this.open(), Math.min(8000, 600 * 2 ** this.attempts));
    };
  }

  private forget(): void {
    this.snapshots = [];
    this.history = [];
    this.clockOffset = null;
    this.lastInput = '';
  }

  private keep(snapshot: ArenaSnapshot): void {
    const offset = performance.now() / 1000 - snapshot.tick / ARENA.tickRate;
    // Early packets show the true clock, late ones only pull it back slowly.
    if (this.clockOffset === null || Math.abs(offset - this.clockOffset) > 0.5) {
      this.clockOffset = offset;
      this.snapshots = [];
    } else {
      this.clockOffset += (offset - this.clockOffset) * (offset < this.clockOffset ? 0.2 : 0.02);
    }
    this.snapshots.push(snapshot);
    if (this.snapshots.length > 40) this.snapshots.shift();
    this.history.push(snapshot);
    if (this.history.length > HISTORY) this.history.shift();
  }
}
