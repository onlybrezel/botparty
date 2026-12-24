import {
  ARENA,
  ArenaPhase,
  arenaTeamOf,
  encodeArenaSnapshot,
  type ArenaInput,
  type ArenaPhaseValue,
  type ArenaPlayer,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { BotDriver } from './bots.js';
import { ArenaWorld } from './world.js';

const seconds = (value: number) => Math.round(value * ARENA.tickRate);
const COUNTDOWN = seconds(3);
const AFTER_GOAL = seconds(3.2);
const AFTER_MATCH = seconds(9);
const IDLE_LIMIT = seconds(75);
const BOT_NAMES = ['Sprocket', 'Diode', 'Gizmo', 'Rivet', 'Solder', 'Ratchet'];

/** One connected browser. */
export interface Guest {
  readonly name: string;
  send(message: ArenaServerMessage): void;
  sendSnapshot(bytes: Uint8Array): void;
}

interface Seat {
  guest: Guest | null;
  goals: number;
  idleTicks: number;
}

export class Room {
  readonly guests = new Set<Guest>();
  readonly world = new ArenaWorld();
  score: [number, number] = [0, 0];
  phase: ArenaPhaseValue = ArenaPhase.Countdown;
  private readonly bots = new BotDriver();
  private readonly seats = Array.from({ length: ARENA.seats }, (): Seat => ({ guest: null, goals: 0, idleTicks: 0 }));
  private tick = 0;
  private phaseTicks = COUNTDOWN;
  private matchTicks = seconds(ARENA.matchSeconds);
  private overtime = false;
  private lastTouch: [number | null, number | null] = [null, null];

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
    this.seats[index] = { guest, goals: 0, idleTicks: 0 };
    this.welcome(guest);
    this.announce(guest);
    return true;
  }

  stand(guest: Guest): void {
    const index = this.seatOf(guest);
    if (index === null) return;
    this.seats[index] = { guest: null, goals: 0, idleTicks: 0 };
    if (this.guests.has(guest)) this.welcome(guest);
    this.announce(guest);
  }

  input(guest: Guest, input: ArenaInput): void {
    const index = this.seatOf(guest);
    const seat = index === null ? undefined : this.seats[index];
    const robot = index === null ? undefined : this.world.robots[index];
    if (!seat || !robot) return;
    if (input.throttle !== 0 || input.steer !== 0 || input.jump || input.boost) seat.idleTicks = 0;
    robot.input = input;
  }

  step(): void {
    this.tick += 1;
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
      if (this.lastTouch[0] !== hit.seat) this.lastTouch = [hit.seat, this.lastTouch[0]];
    }
    this.advance();
    if (this.tick % (ARENA.tickRate / ARENA.snapshotRate) === 0) this.sendSnapshot();
  }

  close(): void {
    this.world.free();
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
    const speed = this.world.ball.linvel();
    this.score[team] += 1;
    const [last, before] = this.lastTouch;
    const scorer = [last, before].find((seat) => seat !== null && arenaTeamOf(seat) === team) ?? null;
    const seat = scorer ?? last;
    if (scorer !== null) (this.seats[scorer] as Seat).goals += 1;
    this.broadcast({
      t: 'goal',
      team,
      seat,
      name: seat === null ? '' : this.nameOf(seat),
      own: scorer === null,
      speed: Math.round(Math.hypot(speed.x, speed.y, speed.z)),
    });
    this.announce();
    this.world.blast();
    this.phase = ArenaPhase.Goal;
    this.phaseTicks = AFTER_GOAL;
  }

  private kickOff(): void {
    this.world.reset();
    this.lastTouch = [null, null];
    this.phase = ArenaPhase.Countdown;
    this.phaseTicks = COUNTDOWN;
  }

  private end(): void {
    this.phase = ArenaPhase.Ended;
    this.phaseTicks = AFTER_MATCH;
  }

  private newMatch(): void {
    this.score = [0, 0];
    this.overtime = false;
    this.matchTicks = seconds(ARENA.matchSeconds);
    for (const seat of this.seats) seat.goals = 0;
    this.announce();
    this.kickOff();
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
      goals: seat.goals,
    }));
  }

  private get watching(): number {
    return this.guests.size - (ARENA.seats - this.freeSeats);
  }

  private welcome(guest: Guest): void {
    guest.send({
      t: 'welcome',
      room: this.id,
      seat: this.seatOf(guest),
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
      pads: this.world.pads,
      ball: body(this.world.ball),
      robots: this.world.robots.map((robot) => ({
        ...body(robot.body),
        boosting: robot.boosting,
        grounded: robot.grounded,
        fuel: robot.fuel,
      })),
    });
    for (const guest of this.guests) guest.sendSnapshot(bytes);
  }
}
