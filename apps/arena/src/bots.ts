import { ARENA, ARENA_CRATES, ARENA_PADS, ArenaItem, type ArenaInput } from '@botparty/shared/arena';
import type { ArenaWorld, Robot } from './world.js';

interface Memory {
  stuckTicks: number;
  reverseTicks: number;
  reverseSteer: number;
  aimError: number;
  aimTicks: number;
  useTicks: number;
}

const clamp = (value: number, limit = 1) => Math.max(-limit, Math.min(limit, value));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Drives every robot without a person. */
export class BotDriver {
  private readonly memory = Array.from({ length: ARENA.seats }, (): Memory => ({
    stuckTicks: 0,
    reverseTicks: 0,
    reverseSteer: 1,
    aimError: 0,
    aimTicks: 0,
    useTicks: 0,
  }));

  think(world: ArenaWorld, seats: ReadonlySet<number>): void {
    for (const team of [0, 1] as const) {
      const side = team === 0 ? 1 : -1;
      const ball = world.ball.translation();
      const cost = (robot: Robot) => {
        const at = robot.body.translation();
        const behind = (ball.x - at.x) * side;
        return Math.hypot(ball.x - at.x, ball.z - at.z) + (behind < 0 ? 9 : 0);
      };
      const order = world.robots
        .filter((robot) => robot.team === team && robot.wreckedTicks === 0)
        .sort((a, b) => cost(a) - cost(b));
      const rest = order.slice(1).sort((a, b) => (a.body.translation().x - b.body.translation().x) * side);
      for (const robot of order) {
        if (!seats.has(robot.seat)) continue;
        const role = robot === order[0] ? 'attack' : robot === rest[0] ? 'keep' : 'support';
        // With two balls, the third robot goes for the other one.
        const second = role === 'support' ? world.balls[1] : undefined;
        robot.input = second
          ? this.decide(world, robot, side, 'attack', second)
          : this.decide(world, robot, side, role, world.ball);
        robot.input.use = this.wantsItem(world, robot, side);
      }
    }
  }

  private decide(world: ArenaWorld, robot: Robot, side: number, role: 'attack' | 'keep' | 'support', target: ArenaWorld['ball']): ArenaInput {
    const memory = this.memory[robot.seat] as Memory;
    const at = robot.body.translation();
    const ball = target.translation();
    const speed = target.linvel();

    if (memory.reverseTicks > 0) {
      memory.reverseTicks -= 1;
      return { throttle: -1, steer: memory.reverseSteer, jump: false, boost: false, use: false };
    }
    if (memory.aimTicks-- <= 0) {
      memory.aimTicks = 40 + Math.random() * 60;
      memory.aimError = (Math.random() - 0.5) * 5;
    }

    const distance = Math.hypot(ball.x - at.x, ball.z - at.z);
    const ahead = Math.min(1, distance / 20);
    const bx = clamp(ball.x + speed.x * ahead, ARENA.halfLength);
    const bz = clamp(ball.z + speed.z * ahead, ARENA.halfWidth - 1);
    const goalX = side * (ARENA.halfLength + 2);
    const goalLength = Math.hypot(goalX - bx, memory.aimError - bz) || 1;
    const gx = (goalX - bx) / goalLength;
    const gz = (memory.aimError - bz) / goalLength;

    let tx: number;
    let tz: number;
    let shoot = false;
    let brake = false;
    const ownGoalDistance = Math.hypot(ball.x + side * ARENA.halfLength, ball.z);
    const goalSide = (ball.x - at.x) * side > 0;

    if (role === 'attack' || (role === 'keep' && ownGoalDistance < 13 && goalSide)) {
      const aligned = ((bx - at.x) * gx + (bz - at.z) * gz) / (Math.hypot(bx - at.x, bz - at.z) || 1);
      if (aligned > 0.72 || (goalSide && ownGoalDistance < 13 && (bx - at.x) * side > 1)) {
        tx = bx;
        tz = bz;
        shoot = true;
      } else {
        const back = 3 + Math.min(6, distance * 0.35);
        tx = bx - gx * back;
        tz = bz - gz * back;
        // On the wrong side, drive around the ball instead of pushing it home.
        if (!goalSide && Math.abs(at.z - bz) < 4) tz += (at.z >= bz ? 1 : -1) * 5;
      }
    } else if (role === 'keep') {
      tx = -side * (ARENA.halfLength - 4);
      tz = clamp(ball.z * 0.45, ARENA.goalHalfWidth - 1.5);
      brake = true;
    } else {
      const pad = ARENA_PADS.findIndex(
        ([x, z], index) => (world.pads & (1 << index)) !== 0 && Math.hypot(x - at.x, z - at.z) < 14,
      );
      const crate = ARENA_CRATES.findIndex(
        ([x, z], index) => (world.crates & (1 << index)) !== 0 && Math.hypot(x - at.x, z - at.z) < 16,
      );
      const wanted = robot.fuel < 45 ? ARENA_PADS[pad] : robot.item === ArenaItem.None ? ARENA_CRATES[crate] : undefined;
      tx = wanted?.[0] ?? bx - side * 12;
      tz = wanted?.[1] ?? clamp(-bz * 0.5 + (bz >= 0 ? -4 : 4), 14);
      brake = !wanted;
    }
    if (robot.magnetTicks > 0) {
      // The ball comes along, so straight for the goal.
      tx = goalX;
      tz = 0;
      shoot = false;
      brake = false;
    }
    tx = clamp(tx, ARENA.halfLength - 1.5);
    tz = clamp(tz, ARENA.halfWidth - 1.5);

    // Out of a goal, or into it, only through the middle of the opening.
    const opening = ARENA.goalHalfWidth - 1.6;
    if (Math.abs(at.x) > ARENA.halfLength - 0.8) {
      const end = Math.sign(at.x);
      if (Math.abs(at.z) < ARENA.goalHalfWidth) {
        tx = end * (ARENA.halfLength - 5);
        tz = clamp(at.z, opening - 1);
        brake = false;
      }
    } else if (Math.abs(at.x) > ARENA.halfLength - 3 && Math.abs(at.z) < ARENA.goalHalfWidth + 3) {
      // Along the goal line, keep clear of the posts.
      if (Math.abs(tx) > ARENA.halfLength - 3) tx = Math.sign(tx) * (ARENA.halfLength - 3);
    }

    const way = Math.hypot(tx - at.x, tz - at.z);
    const error = wrap(Math.atan2(-(tz - at.z), tx - at.x) - robot.yaw);
    let throttle = Math.abs(error) < 1 ? 1 : Math.abs(error) < 1.9 ? 0.45 : 0.1;
    let steer = clamp(-error * 2.4);
    if (brake && way < 5) throttle *= way / 5;
    if (brake && way < 1.5) {
      throttle = 0;
      steer = clamp(-wrap(Math.atan2(-(ball.z - at.z), ball.x - at.x) - robot.yaw) * 2);
    }

    const velocity = robot.body.linvel();
    if (throttle > 0.8 && Math.hypot(velocity.x, velocity.z) < 1.5) memory.stuckTicks += 1;
    else memory.stuckTicks = 0;
    if (memory.stuckTicks > 40) {
      memory.stuckTicks = 0;
      memory.reverseTicks = 32;
      memory.reverseSteer = Math.random() < 0.5 ? -1 : 1;
    }

    const high = ball.y > 2.6 && ball.y < 6.5 && distance < 4.5;
    return {
      throttle,
      steer,
      jump: shoot && high && robot.grounded && Math.abs(error) < 0.6,
      boost: robot.fuel > 12 && Math.abs(error) < 0.22 && ((shoot && distance > 5) || way > 20),
      use: false,
    };
  }

  private wantsItem(world: ArenaWorld, robot: Robot, side: number): boolean {
    const memory = this.memory[robot.seat] as Memory;
    const at = robot.body.translation();
    if (robot.magnetTicks > 0) {
      // Shoot the ball it holds once the goal is ahead.
      const toGoal = Math.atan2(at.z, side * ARENA.halfLength - at.x);
      return Math.abs(at.x * side - ARENA.halfLength) < 17 && Math.abs(wrap(toGoal - robot.yaw)) < 0.25;
    }
    if (robot.item === ArenaItem.None) {
      memory.useTicks = 50 + Math.random() * 200;
      return false;
    }
    memory.useTicks -= 1;
    if (memory.useTicks > 0) return false;
    const ball = world.ball.translation();
    const [dx, dz] = [ball.x - at.x, ball.z - at.z];
    const distance = Math.hypot(dx, dz) || 1;
    const facing = (dx * robot.forward.x + dz * robot.forward.z) / distance;
    if (robot.item === ArenaItem.Magnet) return distance < 7 && facing > 0.6 && robot.forward.x * side > 0.2;
    if (robot.item === ArenaItem.Glove) return distance < 7 && facing > 0.85 && dx * side > 0;
    return true;
  }
}
