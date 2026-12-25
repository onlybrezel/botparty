/** Field sizes and network format of the robot football game. Lengths are in game units. */

/** Goes up with every change to the network format. Pages with another one reload. */
export const ARENA_VERSION = 3;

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
  bigBallRadius: 2.3,
  giantScale: 1.9,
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

/** Positions of the crates with a power-up as [x, z]. */
export const ARENA_CRATES: ReadonlyArray<readonly [number, number]> = [
  [0, 8],
  [0, -8],
  [11, 16],
  [11, -16],
  [-11, 16],
  [-11, -16],
];

export const ArenaItem = { None: 0, Magnet: 1, Glove: 2, Ice: 3, Giant: 4 } as const;
export type ArenaItemValue = (typeof ArenaItem)[keyof typeof ArenaItem];

/** Rules that hold from one kick-off to the next goal. */
export const ArenaMode = { Normal: 0, LowGravity: 1, TwoBalls: 2, BigBall: 3 } as const;
export type ArenaModeValue = (typeof ArenaMode)[keyof typeof ArenaMode];

export const arenaBallRadius = (mode: ArenaModeValue): number =>
  mode === ArenaMode.BigBall ? ARENA.bigBallRadius : ARENA.ballRadius;

export const ArenaPhase = { Countdown: 0, Play: 1, Goal: 2, Ended: 3 } as const;
export type ArenaPhaseValue = (typeof ArenaPhase)[keyof typeof ArenaPhase];
export type ArenaTeam = 0 | 1;

/** Seats 0, 2, 4 play for team 0, seats 1, 3, 5 for team 1. Team 0 shoots towards +x. */
export const arenaTeamOf = (seat: number): ArenaTeam => (seat % 2 === 0 ? 0 : 1);

/** What players can say. The game sends only the number, so there is nothing to moderate. */
export const ARENA_PHRASES = ['Hello!', 'Nice shot!', 'Great save!', 'Pass!', 'Sorry!', 'Good game!'] as const;

export interface ArenaPlayer {
  seat: number;
  name: string;
  bot: boolean;
  /** Plays under the name of an account. */
  member: boolean;
  goals: number;
  wrecks: number;
}

export type ArenaServerMessage =
  | { t: 'welcome'; version: number; room: number; seat: number | null; you: string; member: boolean; players: ArenaPlayer[]; watching: number }
  | { t: 'players'; players: ArenaPlayer[]; watching: number }
  | { t: 'goal'; team: ArenaTeam; name: string; seat: number | null; own: boolean; speed: number }
  | { t: 'hit'; power: number; x: number; y: number; z: number }
  | { t: 'wreck'; seat: number; by: number; x: number; y: number; z: number }
  | { t: 'use'; seat: number; item: ArenaItemValue }
  | { t: 'say'; seat: number; phrase: number }
  | { t: 'full' }
  | { t: 'idle' };

export type ArenaClientMessage = { t: 'join' } | { t: 'leave' } | { t: 'say'; phrase: number };

export interface ArenaInput {
  throttle: number;
  steer: number;
  jump: boolean;
  boost: boolean;
  use: boolean;
}

export interface ArenaBody {
  p: [number, number, number];
  q: [number, number, number, number];
}

export interface ArenaRobotState extends ArenaBody {
  boosting: boolean;
  grounded: boolean;
  /** In pieces, until it comes back. */
  wrecked: boolean;
  giant: boolean;
  frozen: boolean;
  magnet: boolean;
  punching: boolean;
  fuel: number;
  item: ArenaItemValue;
}

export interface ArenaSnapshot {
  tick: number;
  phase: ArenaPhaseValue;
  overtime: boolean;
  /** Tenths of a second left in the current phase, or in the match while playing. */
  clock: number;
  score: [number, number];
  mode: ArenaModeValue;
  pads: number;
  crates: number;
  /** The second ball only exists in rounds with two balls. */
  balls: ArenaBody[];
  robots: ArenaRobotState[];
}

const POSITION = 800;
const ROTATION = 32767;
const HEADER = 13;
const BODY = 14;
const BALLS = 2;
const ROBOT = BODY + 3;
const ROBOTS = HEADER + BODY * BALLS;
export const ARENA_SNAPSHOT_BYTES = ROBOTS + ROBOT * ARENA.seats;
const FLAGS = ['boosting', 'grounded', 'wrecked', 'giant', 'frozen', 'magnet', 'punching'] as const;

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
  view.setUint8(11, snapshot.mode);
  view.setUint8(12, snapshot.crates);
  snapshot.balls.slice(0, BALLS).forEach((ball, index) => writeBody(view, HEADER + index * BODY, ball));
  snapshot.robots.forEach((robot, index) => {
    const offset = ROBOTS + index * ROBOT;
    writeBody(view, offset, robot);
    view.setUint8(offset + BODY, FLAGS.reduce((flags, name, bit) => flags | (robot[name] ? 1 << bit : 0), 0));
    view.setUint8(offset + BODY + 1, Math.round(Math.max(0, Math.min(100, robot.fuel))));
    view.setUint8(offset + BODY + 2, robot.item);
  });
  return bytes;
}

export function decodeArenaSnapshot(buffer: ArrayBuffer): ArenaSnapshot | null {
  if (buffer.byteLength !== ARENA_SNAPSHOT_BYTES) return null;
  const view = new DataView(buffer);
  const robots: ArenaRobotState[] = [];
  for (let index = 0; index < ARENA.seats; index += 1) {
    const offset = ROBOTS + index * ROBOT;
    const flags = view.getUint8(offset + BODY);
    const flag = (name: (typeof FLAGS)[number]) => (flags & (1 << FLAGS.indexOf(name))) !== 0;
    robots.push({
      ...readBody(view, offset),
      boosting: flag('boosting'),
      grounded: flag('grounded'),
      wrecked: flag('wrecked'),
      giant: flag('giant'),
      frozen: flag('frozen'),
      magnet: flag('magnet'),
      punching: flag('punching'),
      fuel: view.getUint8(offset + BODY + 1),
      item: Math.min(4, view.getUint8(offset + BODY + 2)) as ArenaItemValue,
    });
  }
  const mode = Math.min(3, view.getUint8(11)) as ArenaModeValue;
  return {
    tick: view.getUint32(0, true),
    phase: Math.min(3, view.getUint8(4)) as ArenaPhaseValue,
    overtime: view.getUint8(5) === 1,
    clock: view.getUint16(6, true),
    score: [view.getUint8(8), view.getUint8(9)],
    mode,
    pads: view.getUint8(10),
    crates: view.getUint8(12),
    balls: Array.from({ length: mode === ArenaMode.TwoBalls ? 2 : 1 }, (_, index) => readBody(view, HEADER + index * BODY)),
    robots,
  };
}

export function encodeArenaInput(input: ArenaInput): Uint8Array<ArrayBuffer> {
  const axis = (value: number) => Math.round(Math.max(-1, Math.min(1, value)) * 100) + 100;
  const buttons = (input.jump ? 1 : 0) | (input.boost ? 2 : 0) | (input.use ? 4 : 0);
  return new Uint8Array([axis(input.throttle), axis(input.steer), buttons]);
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
    use: (buttons & 4) !== 0,
  };
}
