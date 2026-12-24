import type * as THREE from 'three';
import { ARENA, ArenaPhase, type ArenaTeam } from '@botparty/shared/arena';
import type { ArenaConnection, ArenaFrame } from './connection';

const BEFORE_TICKS = 2.2 * ARENA.tickRate;
const AFTER_TICKS = 0.35 * ARENA.tickRate;
const WAIT_SECONDS = 1.35;
const SPEED = 0.55;

/** Shows the last goal again in slow motion. */
export class Replay {
  team: ArenaTeam = 0;
  private goalTick = 0;
  private tick = 0;
  private wait = 0;
  private state: 'off' | 'waiting' | 'running' = 'off';
  private side = 1;

  get running(): boolean {
    return this.state === 'running';
  }

  goal(tick: number, team: ArenaTeam, ballZ: number): void {
    this.goalTick = tick;
    this.team = team;
    this.wait = WAIT_SECONDS;
    this.state = 'waiting';
    // From the far side of the shot, so the robots do not hide the ball.
    this.side = ballZ > 0 ? -1 : 1;
  }

  /** Returns what happens in this picture of the replay. */
  update(delta: number, connection: ArenaConnection): 'start' | 'goal' | 'end' | null {
    if (this.state === 'off') return null;
    const phase = connection.latest?.phase;
    if (phase !== undefined && phase !== ArenaPhase.Goal && phase !== ArenaPhase.Play) return this.stop();
    if (this.state === 'waiting') {
      this.wait -= delta;
      if (this.wait > 0) return null;
      this.tick = this.goalTick - BEFORE_TICKS;
      if (!connection.past(this.tick)) return this.stop();
      this.state = 'running';
      return 'start';
    }
    const before = this.tick;
    this.tick += delta * ARENA.tickRate * SPEED;
    if (this.tick > this.goalTick + AFTER_TICKS) return this.stop();
    return before < this.goalTick && this.tick >= this.goalTick ? 'goal' : null;
  }

  frame(connection: ArenaConnection): ArenaFrame | null {
    return this.running ? connection.past(this.tick) : null;
  }

  /** A camera at the corner of the goal that slides along with the shot. */
  camera(ball: THREE.Vector3, wanted: THREE.Vector3, look: THREE.Vector3): void {
    const goalSide = this.team === 0 ? 1 : -1;
    const done = Math.min(1, Math.max(0, 1 - (this.goalTick - this.tick) / BEFORE_TICKS));
    wanted.set(goalSide * (ARENA.halfLength - 5 - done * 5), 2.6 + done * 2.2, this.side * (13 - done * 3));
    look.copy(ball);
    look.y = Math.max(1, ball.y);
  }

  private stop(): 'end' | null {
    const ran = this.state === 'running';
    this.state = 'off';
    return ran ? 'end' : null;
  }
}
