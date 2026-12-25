import {
  ARENA,
  ARENA_PHRASES,
  ARENA_VERSION,
  ArenaItem,
  ArenaMode,
  ArenaPhase,
  arenaTeamOf,
  encodeArenaSnapshot,
  type ArenaInput,
  type ArenaModeValue,
  type ArenaPhaseValue,
  type ArenaPlayer,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { BotDriver } from './bots.js';
import { ArenaWorld, NO_INPUT } from './world.js';

const seconds = (value: number) => Math.round(value * ARENA.tickRate);
const COUNTDOWN = seconds(3);
/** Long enough for the replay of the goal. */
const AFTER_GOAL = seconds(6.4);
/** Who touched the ball last in the scoring team gets the goal, unless that was too long ago. */
const TOUCH_COUNTS = seconds(5.5);
const SPECIAL_ROUNDS = [ArenaMode.LowGravity, ArenaMode.TwoBalls, ArenaMode.BigBall];
const SPECIAL_CHANCE = 0.45;
const AFTER_MATCH = seconds(9);
const IDLE_LIMIT = seconds(75);
/** A browser repeats held keys four times a second. A hidden tab or a lost connection does not. */
const INPUT_VALID = seconds(1);
const SAY_PAUSE = seconds(1.5);
const BOT_NAMES = ['Sprocket', 'Diode', 'Gizmo', 'Rivet', 'Solder', 'Ratchet'];

/** One connected browser. */
export interface Guest {
  readonly name: string;
  readonly member: boolean;
  send(message: ArenaServerMessage): void;
  sendSnapshot(bytes: Uint8Array): void;
}

interface Seat {
  guest: Guest | null;
  goals: number;
  wrecks: number;
  idleTicks: number;
  /** When the browser last said what is pressed */
  inputTick: number;
  /** Nothing is said before this moment */
  quietUntil: number;
}

const newSeat = (guest: Guest | null = null, tick = 0): Seat => ({
  guest,
  goals: 0,
  wrecks: 0,
  idleTicks: 0,
  inputTick: tick,
  quietUntil: 0,
});

export class Room {
  readonly guests = new Set<Guest>();
  readonly world = new ArenaWorld();
  score: [number, number] = [0, 0];
  phase: ArenaPhaseValue = ArenaPhase.Countdown;
  private readonly bots = new BotDriver();
  private readonly seats = Array.from({ length: ARENA.seats }, () => newSeat());
  private tick = 0;
  private phaseTicks = COUNTDOWN;
  private matchTicks = seconds(ARENA.matchSeconds);
  private overtime = false;
  private touches: { seat: number; tick: number }[] = [];

  constructor(readonly id: number) {}

  get freeSeats(): number {
    return this.seats.filter((seat) => seat.guest === null).length;
  }

  seatOf(guest: Guest): number | null {
    const index = this.seats.findIndex((seat) => seat.guest === guest);
    return index < 0 ? null : index;
  }

  enter(guest: Guest): void {
    this.guests.add(guest);
    this.welcome(guest);
    this.announce(guest);
  }

  exit(guest: Guest): void {
    this.stand(guest);
    this.guests.delete(guest);
    this.announce();
  }

  /** Takes over a robot in the team with fewer people. */
  sit(guest: Guest): boolean {
    if (this.seatOf(guest) !== null) return true;
    const people = [0, 0];
    this.seats.forEach((seat, index) => {
      if (seat.guest) people[arenaTeamOf(index)] = (people[arenaTeamOf(index)] ?? 0) + 1;
    });
    const wanted = (people[0] ?? 0) <= (people[1] ?? 0) ? 0 : 1;
    const free = this.seats.flatMap((seat, index) => (seat.guest ? [] : [index]));
    const index = free.find((entry) => arenaTeamOf(entry) === wanted) ?? free[0];
    if (index === undefined) return false;
    this.seats[index] = newSeat(guest, this.tick);
    this.welcome(guest);
    this.announce(guest);
    return true;
  }

  stand(guest: Guest): void {
    const index = this.seatOf(guest);
    if (index === null) return;
    this.seats[index] = newSeat();
    if (this.guests.has(guest)) this.welcome(guest);
    this.announce(guest);
  }

  input(guest: Guest, input: ArenaInput): void {
    const index = this.seatOf(guest);
    const seat = index === null ? undefined : this.seats[index];
    const robot = index === null ? undefined : this.world.robots[index];
    if (!seat || !robot) return;
    if (input.throttle !== 0 || input.steer !== 0 || input.jump || input.boost || input.use) seat.idleTicks = 0;
    seat.inputTick = this.tick;
    robot.input = input;
  }

  say(guest: Guest, phrase: number): void {
    const index = this.seatOf(guest);
    const speaker = index === null ? undefined : this.seats[index];
    if (index === null || !speaker || !Number.isInteger(phrase) || !ARENA_PHRASES[phrase]) return;
    if (this.tick < speaker.quietUntil) return;
    speaker.quietUntil = this.tick + SAY_PAUSE;
    this.broadcast({ t: 'say', seat: index, phrase });
  }

  step(): void {
    this.tick += 1;
    this.releaseKeys();
    const playing = this.phase === ArenaPhase.Play;
    if (playing) {
      const free = new Set(this.seats.flatMap((seat, index) => (seat.guest ? [] : [index])));
      this.bots.think(this.world, free);
      this.dropIdle();
    }
    const hits = this.world.step(playing || this.phase === ArenaPhase.Goal);
    for (const hit of hits) {
      if (hit.power > 5) {
        this.broadcast({ t: 'hit', power: Math.round(hit.power), x: hit.at.x, y: hit.at.y, z: hit.at.z });
      }
      this.touches = [{ seat: hit.seat, tick: this.tick }, ...this.touches.filter((touch) => touch.seat !== hit.seat)];
    }
    this.report();
    this.advance();
    if (this.tick % (ARENA.tickRate / ARENA.snapshotRate) === 0) this.sendSnapshot();
  }

  close(): void {
    this.world.free();
  }

  private report(): void {
    for (const event of this.world.events.splice(0)) {
      if (event.t === 'use') {
        this.broadcast(event);
        continue;
      }
      (this.seats[event.by] as Seat).wrecks += 1;
      this.broadcast({ t: 'wreck', seat: event.seat, by: event.by, x: event.at.x, y: event.at.y, z: event.at.z });
      this.announce();
    }
  }

  private advance(): void {
    if (this.phase === ArenaPhase.Play) {
      const team = this.world.goal();
      if (team !== null) {
        this.goal(team);
        return;
      }
      if (this.overtime) this.matchTicks += 1;
      else if (this.matchTicks > 0) this.matchTicks -= 1;
      if (this.overtime || this.matchTicks > 0) return;
      if (this.score[0] === this.score[1]) {
        this.overtime = true;
        this.kickOff();
      } else {
        this.end();
      }
      return;
    }
    this.phaseTicks -= 1;
    if (this.phaseTicks > 0) return;
    if (this.phase === ArenaPhase.Countdown) {
      this.phase = ArenaPhase.Play;
    } else if (this.phase === ArenaPhase.Ended) {
      this.newMatch();
    } else if (this.overtime || this.matchTicks <= 0) {
      this.end();
    } else {
      this.kickOff();
    }
  }

  private goal(team: 0 | 1): void {
    const fastest = this.world.balls.reduce((a, b) => (Math.abs(b.translation().x) > Math.abs(a.translation().x) ? b : a));
    const speed = fastest.linvel();
    this.score[team] += 1;
    const scorer = this.touches.find((touch) => arenaTeamOf(touch.seat) === team && this.tick - touch.tick < TOUCH_COUNTS)?.seat ?? null;
    const seat = scorer ?? this.touches[0]?.seat ?? null;
    if (scorer !== null) (this.seats[scorer] as Seat).goals += 1;
    this.broadcast({
      t: 'goal',
      team,
      seat,
      name: seat === null ? '' : this.nameOf(seat),
      own: scorer === null && seat !== null && arenaTeamOf(seat) !== team,
      speed: Math.round(Math.hypot(speed.x, speed.y, speed.z)),
    });
    this.announce();
    this.world.blast(team);
    this.phase = ArenaPhase.Goal;
    this.phaseTicks = AFTER_GOAL;
  }

  private kickOff(mode: ArenaModeValue = this.nextMode()): void {
    this.world.reset(mode);
    this.touches = [];
    this.phase = ArenaPhase.Countdown;
    this.phaseTicks = COUNTDOWN;
  }

  /** Now and then a round has its own rules, but never two in a row. */
  private nextMode(): ArenaModeValue {
    if (this.world.mode !== ArenaMode.Normal || Math.random() > SPECIAL_CHANCE) return ArenaMode.Normal;
    return SPECIAL_ROUNDS[Math.floor(Math.random() * SPECIAL_ROUNDS.length)] ?? ArenaMode.Normal;
  }

  private end(): void {
    this.phase = ArenaPhase.Ended;
    this.phaseTicks = AFTER_MATCH;
  }

  private newMatch(): void {
    this.score = [0, 0];
    this.overtime = false;
    this.matchTicks = seconds(ARENA.matchSeconds);
    for (const seat of this.seats) seat.goals = seat.wrecks = 0;
    for (const robot of this.world.robots) robot.item = ArenaItem.None;
    this.announce();
    this.kickOff(ArenaMode.Normal);
  }

  private releaseKeys(): void {
    this.seats.forEach((seat, index) => {
      const robot = this.world.robots[index];
      if (seat.guest && robot && this.tick - seat.inputTick > INPUT_VALID) robot.input = NO_INPUT;
    });
  }

  private dropIdle(): void {
    for (const seat of this.seats) {
      if (!seat.guest) continue;
      seat.idleTicks += 1;
      if (seat.idleTicks < IDLE_LIMIT) continue;
      const { guest } = seat;
      this.stand(guest);
      guest.send({ t: 'idle' });
    }
  }

  private nameOf(index: number): string {
    return this.seats[index]?.guest?.name ?? BOT_NAMES[index] ?? '';
  }

  private players(): ArenaPlayer[] {
    return this.seats.map((seat, index) => ({
      seat: index,
      name: this.nameOf(index),
      bot: seat.guest === null,
      member: seat.guest?.member ?? false,
      goals: seat.goals,
      wrecks: seat.wrecks,
    }));
  }

  private get watching(): number {
    return this.guests.size - (ARENA.seats - this.freeSeats);
  }

  private welcome(guest: Guest): void {
    guest.send({
      t: 'welcome',
      version: ARENA_VERSION,
      room: this.id,
      seat: this.seatOf(guest),
      you: guest.name,
      member: guest.member,
      players: this.players(),
      watching: this.watching,
    });
  }

  private announce(except?: Guest): void {
    this.broadcast({ t: 'players', players: this.players(), watching: this.watching }, except);
  }

  private broadcast(message: ArenaServerMessage, except?: Guest): void {
    for (const guest of this.guests) if (guest !== except) guest.send(message);
  }

  private sendSnapshot(): void {
    if (this.guests.size === 0) return;
    const body = (rigid: ArenaWorld['ball']) => {
      const p = rigid.translation();
      const q = rigid.rotation();
      return {
        p: [p.x, p.y, p.z] as [number, number, number],
        q: [q.x, q.y, q.z, q.w] as [number, number, number, number],
      };
    };
    const left = this.phase === ArenaPhase.Play || this.phase === ArenaPhase.Goal ? this.matchTicks : this.phaseTicks;
    const bytes = encodeArenaSnapshot({
      tick: this.tick,
      phase: this.phase,
      overtime: this.overtime,
      clock: (left / ARENA.tickRate) * 10,
      score: this.score,
      mode: this.world.mode,
      pads: this.world.pads,
      crates: this.world.crates,
      balls: this.world.balls.map(body),
      robots: this.world.robots.map((robot) => ({
        ...body(robot.body),
        boosting: robot.boosting,
        grounded: robot.grounded,
        wrecked: robot.wreckedTicks > 0,
        giant: robot.scale > 1,
        frozen: robot.frozenTicks > 0,
        magnet: robot.magnetTicks > 0,
        punching: robot.punchTicks > 0,
        fuel: robot.fuel,
        item: robot.item,
      })),
    });
    for (const guest of this.guests) guest.sendSnapshot(bytes);
  }
}
