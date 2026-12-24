/** Field sizes and network format of the robot football game. Lengths are in game units. */

export const ARENA = {
  halfLength: 32,
  halfWidth: 20,
  corner: 7,
  wallHeight: 15,
  rampSize: 1.7,
  goalHalfWidth: 6.5,
  goalHeight: 5.6,
  goalDepth: 4.5,
  ballRadius: 1.3,
  robotHalf: { x: 1.05, y: 0.55, z: 0.8 },
  seats: 6,
  matchSeconds: 180,
  tickRate: 60,
  snapshotRate: 30,
} as const;

/** Positions of the boost pads as [x, z]. */
export const ARENA_PADS: ReadonlyArray<readonly [number, number]> = [
  [0, 14.5],
  [0, -14.5],
  [20, 12],
  [20, -12],
  [-20, 12],
  [-20, -12],
];

export const ArenaPhase = { Countdown: 0, Play: 1, Goal: 2, Ended: 3 } as const;
export type ArenaPhaseValue = (typeof ArenaPhase)[keyof typeof ArenaPhase];
export type ArenaTeam = 0 | 1;

/** Seats 0, 2, 4 play for team 0, seats 1, 3, 5 for team 1. Team 0 shoots towards +x. */
export const arenaTeamOf = (seat: number): ArenaTeam => (seat % 2 === 0 ? 0 : 1);

export interface ArenaPlayer {
  seat: number;
  name: string;
  bot: boolean;
  goals: number;
}

export type ArenaServerMessage =
  | { t: 'welcome'; room: number; seat: number | null; players: ArenaPlayer[]; watching: number }
  | { t: 'players'; players: ArenaPlayer[]; watching: number }
  | { t: 'goal'; team: ArenaTeam; name: string; seat: number | null; own: boolean; speed: number }
  | { t: 'hit'; power: number; x: number; y: number; z: number }
  | { t: 'full' }
  | { t: 'idle' };

export type ArenaClientMessage = { t: 'join' } | { t: 'leave' };

export interface ArenaInput {
  throttle: number;
  steer: number;
  jump: boolean;
  boost: boolean;
}

export interface ArenaBody {
  p: [number, number, number];
  q: [number, number, number, number];
}

export interface ArenaRobotState extends ArenaBody {
  boosting: boolean;
  grounded: boolean;
  fuel: number;
}

export interface ArenaSnapshot {
  tick: number;
  phase: ArenaPhaseValue;
  overtime: boolean;
  /** Tenths of a second left in the current phase, or in the match while playing. */
  clock: number;
  score: [number, number];
  pads: number;
  ball: ArenaBody;
  robots: ArenaRobotState[];
}

const POSITION = 800;
const ROTATION = 32767;
const HEADER = 11;
const BODY = 14;
const ROBOT = BODY + 2;
export const ARENA_SNAPSHOT_BYTES = HEADER + BODY + ROBOT * ARENA.seats;

const clampInt16 = (value: number) => Math.max(-32767, Math.min(32767, Math.round(value)));

function writeBody(view: DataView, offset: number, body: ArenaBody): void {
  body.p.forEach((value, index) => view.setInt16(offset + index * 2, clampInt16(value * POSITION), true));
  body.q.forEach((value, index) => view.setInt16(offset + 6 + index * 2, clampInt16(value * ROTATION), true));
}

function readBody(view: DataView, offset: number): ArenaBody {
  const position = (index: number) => view.getInt16(offset + index * 2, true) / POSITION;
  const rotation = (index: number) => view.getInt16(offset + 6 + index * 2, true) / ROTATION;
  return {
    p: [position(0), position(1), position(2)],
    q: [rotation(0), rotation(1), rotation(2), rotation(3)],
  };
}

export function encodeArenaSnapshot(snapshot: ArenaSnapshot): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(ARENA_SNAPSHOT_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, snapshot.tick, true);
  view.setUint8(4, snapshot.phase);
  view.setUint8(5, snapshot.overtime ? 1 : 0);
  view.setUint16(6, Math.max(0, Math.min(65535, Math.round(snapshot.clock))), true);
  view.setUint8(8, Math.min(255, snapshot.score[0]));
  view.setUint8(9, Math.min(255, snapshot.score[1]));
  view.setUint8(10, snapshot.pads);
  writeBody(view, HEADER, snapshot.ball);
  snapshot.robots.forEach((robot, index) => {
    const offset = HEADER + BODY + index * ROBOT;
    writeBody(view, offset, robot);
    view.setUint8(offset + BODY, (robot.boosting ? 1 : 0) | (robot.grounded ? 2 : 0));
    view.setUint8(offset + BODY + 1, Math.round(Math.max(0, Math.min(100, robot.fuel))));
  });
  return bytes;
}

export function decodeArenaSnapshot(buffer: ArrayBuffer): ArenaSnapshot | null {
  if (buffer.byteLength !== ARENA_SNAPSHOT_BYTES) return null;
  const view = new DataView(buffer);
  const robots: ArenaRobotState[] = [];
  for (let index = 0; index < ARENA.seats; index += 1) {
    const offset = HEADER + BODY + index * ROBOT;
    const flags = view.getUint8(offset + BODY);
    robots.push({
      ...readBody(view, offset),
      boosting: (flags & 1) !== 0,
      grounded: (flags & 2) !== 0,
      fuel: view.getUint8(offset + BODY + 1),
    });
  }
  return {
    tick: view.getUint32(0, true),
    phase: Math.min(3, view.getUint8(4)) as ArenaPhaseValue,
    overtime: view.getUint8(5) === 1,
    clock: view.getUint16(6, true),
    score: [view.getUint8(8), view.getUint8(9)],
    pads: view.getUint8(10),
    ball: readBody(view, HEADER),
    robots,
  };
}

export function encodeArenaInput(input: ArenaInput): Uint8Array<ArrayBuffer> {
  const axis = (value: number) => Math.round(Math.max(-1, Math.min(1, value)) * 100) + 100;
  return new Uint8Array([axis(input.throttle), axis(input.steer), (input.jump ? 1 : 0) | (input.boost ? 2 : 0)]);
}

export function decodeArenaInput(bytes: Uint8Array): ArenaInput | null {
  const [throttle, steer, buttons] = bytes;
  if (bytes.length !== 3 || throttle === undefined || steer === undefined || buttons === undefined) return null;
  if (throttle > 200 || steer > 200) return null;
  return {
    throttle: (throttle - 100) / 100,
    steer: (steer - 100) / 100,
    jump: (buttons & 1) !== 0,
    boost: (buttons & 2) !== 0,
  };
}
