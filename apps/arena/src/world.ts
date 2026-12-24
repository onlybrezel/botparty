import RAPIER from '@dimforge/rapier3d-compat';
import { ARENA, ARENA_PADS, arenaTeamOf, type ArenaInput, type ArenaTeam } from '@botparty/shared/arena';

const DT = 1 / ARENA.tickRate;
const GRAVITY = 25;
const DRIVE_SPEED = 15;
const DRIVE_ACCELERATION = 36;
const BOOST_SPEED = 27;
const BOOST_ACCELERATION = 34;
const TURN_RATE = 3.7;
const JUMP_SPEED = 9.5;
const BALL_MAX_SPEED = 44;
const JAM_TICKS = 3 * ARENA.tickRate;
const PAD_RADIUS = 1.9;
const PAD_RELOAD_TICKS = 6 * ARENA.tickRate;

type Vec = { x: number; y: number; z: number };

export const vec = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
const approach = (value: number, target: number, step: number) =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);

function rotate(q: { x: number; y: number; z: number; w: number }, v: Vec): Vec {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

export const NO_INPUT: ArenaInput = { throttle: 0, steer: 0, jump: false, boost: false };

export class Robot {
  readonly team: ArenaTeam;
  input: ArenaInput = NO_INPUT;
  fuel = 40;
  boosting = false;
  grounded = false;
  forward = vec(1);
  private jumpHeld = false;
  private airJump = false;
  private airTicks = 0;
  private hitCooldown = 0;
  private tiltedTicks = 0;
  private lastYaw = 0;

  constructor(
    readonly seat: number,
    readonly body: RAPIER.RigidBody,
    readonly collider: RAPIER.Collider,
  ) {
    this.team = arenaTeamOf(seat);
  }

  get yaw(): number {
    return Math.atan2(-this.forward.z, this.forward.x);
  }

  place(x: number, z: number, yaw: number): void {
    this.body.setTranslation(vec(x, ARENA.robotHalf.y + 0.02, z), true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel(vec(), true);
    this.body.setAngvel(vec(), true);
    this.forward = vec(Math.cos(yaw), 0, -Math.sin(yaw));
    this.input = NO_INPUT;
    this.fuel = 40;
    this.boosting = false;
  }

  drive(world: RAPIER.World): void {
    const { input, body } = this;
    const position = body.translation();
    const rotation = body.rotation();
    const forward = rotate(rotation, vec(1));
    const right = rotate(rotation, vec(0, 0, 1));
    const up = rotate(rotation, vec(0, 1));
    this.forward = forward;

    const ray = new RAPIER.Ray(position, vec(-up.x, -up.y, -up.z));
    const floor = world.castRayAndGetNormal(
      ray,
      ARENA.robotHalf.y + 0.3,
      true,
      RAPIER.QueryFilterFlags.ONLY_FIXED,
    );
    this.grounded = floor !== null && floor.normal.y > 0.3;
    const normal: Vec = this.grounded && floor ? floor.normal : vec(0, 1);
    const velocity = { ...body.linvel() };

    if (this.grounded) {
      const speed = dot(velocity, forward);
      const slip = dot(velocity, right);
      const target = input.throttle * DRIVE_SPEED;
      // Above driving speed the robot only rolls out, so a boost is felt for a moment.
      const rate = Math.abs(speed) > DRIVE_SPEED && speed * target >= 0 ? 9 : DRIVE_ACCELERATION;
      const change = approach(speed, target, rate * DT) - speed;
      const grip = slip * (1 - Math.exp(-9 * DT));
      velocity.x += forward.x * change - right.x * grip;
      velocity.y += forward.y * change - right.y * grip;
      velocity.z += forward.z * change - right.z * grip;
      this.airTicks = 0;
      this.airJump = true;
    } else {
      this.airTicks += 1;
    }

    this.boosting = input.boost && this.fuel > 0;
    if (this.boosting) {
      this.fuel = Math.max(0, this.fuel - 34 * DT);
      const lift = this.grounded ? 0 : 34;
      if (dot(velocity, forward) < BOOST_SPEED) {
        const push = (this.grounded ? BOOST_ACCELERATION : BOOST_ACCELERATION * 0.5) * DT;
        velocity.x += forward.x * push;
        velocity.z += forward.z * push;
      }
      if (velocity.y < 11) velocity.y += lift * DT;
    } else {
      this.fuel = Math.min(100, this.fuel + 3 * DT);
    }

    if (input.jump && !this.jumpHeld) {
      if (this.grounded || this.airTicks < 6) {
        velocity.y = Math.max(velocity.y, 0) + JUMP_SPEED;
        this.airTicks = 6;
      } else if (this.airJump) {
        velocity.y = Math.max(velocity.y, 0) + JUMP_SPEED * 0.7;
        velocity.x += forward.x * input.throttle * 6;
        velocity.z += forward.z * input.throttle * 6;
        this.airJump = false;
      }
    }
    this.jumpHeld = input.jump;
    body.setLinvel(velocity, true);

    // Turn to the wanted rate and keep the robot upright on whatever it stands on.
    if (up.y > 0.6) {
      this.tiltedTicks = 0;
      this.lastYaw = this.yaw;
    } else {
      this.tiltedTicks += 1;
    }
    if (this.tiltedTicks > 30) {
      // Wedged on its side between a wall and somebody else: put it back on its tracks.
      body.setRotation({ x: 0, y: Math.sin(this.lastYaw / 2), z: 0, w: Math.cos(this.lastYaw / 2) }, true);
      body.setAngvel(vec(), true);
      this.tiltedTicks = 0;
      return;
    }
    const spin = body.angvel();
    const turn = -input.steer * TURN_RATE * (this.grounded ? 1 : 0.75);
    const upright = this.grounded ? 14 : 6;
    const tilt = vec(
      (up.y * normal.z - up.z * normal.y) * upright,
      0,
      (up.x * normal.y - up.y * normal.x) * upright,
    );
    const blend = 1 - Math.exp(-(this.grounded ? 22 : 8) * DT);
    body.setAngvel(
      vec(
        spin.x + (tilt.x + normal.x * turn - spin.x) * blend,
        spin.y + (normal.y * turn - spin.y) * blend,
        spin.z + (tilt.z + normal.z * turn - spin.z) * blend,
      ),
      true,
    );
    if (this.hitCooldown > 0) this.hitCooldown -= 1;
  }

  /** Gives the ball an extra push, so a fast robot shoots instead of only shoving. */
  kick(ball: RAPIER.RigidBody): number {
    if (this.hitCooldown > 0) return 0;
    const from = this.body.translation();
    const to = ball.translation();
    const own = this.body.linvel();
    const other = ball.linvel();
    const relative = Math.hypot(own.x - other.x, own.y - other.y, own.z - other.z);
    const direction = vec(
      to.x - from.x + this.forward.x * 0.5,
      (to.y - from.y) * 0.45 + 0.1,
      to.z - from.z + this.forward.z * 0.5,
    );
    const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
    const push = Math.min(relative, 34) * 0.55;
    ball.setLinvel(
      vec(
        other.x + (direction.x / length) * push,
        other.y + (direction.y / length) * push,
        other.z + (direction.z / length) * push,
      ),
      true,
    );
    this.hitCooldown = 9;
    return relative;
  }
}

export interface Hit {
  seat: number;
  power: number;
  at: Vec;
}

export class ArenaWorld {
  readonly robots: Robot[] = [];
  readonly ball: RAPIER.RigidBody;
  private readonly world = new RAPIER.World(vec(0, -GRAVITY, 0));
  private readonly ballCollider: RAPIER.Collider;
  private readonly padReload = ARENA_PADS.map(() => 0);
  private resting = vec();
  private restingTicks = 0;

  static async load(): Promise<void> {
    await RAPIER.init();
  }

  constructor() {
    this.world.timestep = DT;
    this.buildField();
    this.ball = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setLinearDamping(0.22).setAngularDamping(0.5),
    );
    this.ballCollider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(ARENA.ballRadius).setMass(0.35).setRestitution(0.72).setFriction(0.35),
      this.ball,
    );
    const half = ARENA.robotHalf;
    for (let seat = 0; seat < ARENA.seats; seat += 1) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true),
      );
      const collider = this.world.createCollider(
        // Round from above, so a robot can always turn away from a wall.
        RAPIER.ColliderDesc.roundCylinder(half.y - 0.25, 0.7, 0.25)
          .setMass(1.6)
          .setFriction(0)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setRestitution(0.2),
        body,
      );
      this.robots.push(new Robot(seat, body, collider));
    }
    this.reset();
  }

  /** Everybody back to the kick-off positions. */
  reset(): void {
    this.ball.setTranslation(vec(0, ARENA.ballRadius + 0.05, 0), true);
    this.ball.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.ball.setLinvel(vec(), true);
    this.ball.setAngvel(vec(), true);
    const spots = [
      [15, 7],
      [15, -7],
      [25, 0],
    ] as const;
    for (const robot of this.robots) {
      const [x, z] = spots[Math.floor(robot.seat / 2)] ?? spots[2];
      const side = robot.team === 0 ? -1 : 1;
      robot.place(side * x, side * z, Math.atan2(side * z, -side * x));
    }
    this.padReload.fill(0);
    this.restingTicks = 0;
  }

  get pads(): number {
    return this.padReload.reduce((mask, reload, index) => (reload === 0 ? mask | (1 << index) : mask), 0);
  }

  step(controlled: boolean): Hit[] {
    for (const robot of this.robots) {
      if (!controlled) robot.input = NO_INPUT;
      robot.drive(this.world);
    }
    const hits: Hit[] = [];
    for (const robot of this.robots) {
      this.world.contactPair(robot.collider, this.ballCollider, (manifold) => {
        if (manifold.numContacts() === 0) return;
        const power = robot.kick(this.ball);
        if (power > 0) hits.push({ seat: robot.seat, power, at: { ...this.ball.translation() } });
      });
    }
    const velocity = this.ball.linvel();
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    if (speed > BALL_MAX_SPEED) {
      const factor = BALL_MAX_SPEED / speed;
      this.ball.setLinvel(vec(velocity.x * factor, velocity.y * factor, velocity.z * factor), true);
    }
    if (controlled) this.freeJammedBall();
    this.world.step();
    this.updatePads();
    return hits;
  }

  /** The team that scored, if the whole ball is behind the line. */
  goal(): ArenaTeam | null {
    const { x } = this.ball.translation();
    const line = ARENA.halfLength + ARENA.ballRadius;
    return x > line ? 0 : x < -line ? 1 : null;
  }

  /** Throws everybody near the goal through the air. */
  blast(): void {
    const center = this.ball.translation();
    for (const robot of this.robots) {
      const at = robot.body.translation();
      const dx = at.x - center.x;
      const dz = at.z - center.z;
      const distance = Math.hypot(dx, dz) || 1;
      if (distance > 18) continue;
      const force = 26 * (1 - distance / 22);
      const velocity = robot.body.linvel();
      robot.body.setLinvel(
        vec(velocity.x + (dx / distance) * force, 11 * (1 - distance / 24), velocity.z + (dz / distance) * force),
        true,
      );
    }
  }

  free(): void {
    this.world.free();
  }

  /** Robots pushing from both sides can hold the ball for minutes. Then it pops up towards the middle. */
  private freeJammedBall(): void {
    const at = this.ball.translation();
    if (Math.hypot(at.x - this.resting.x, at.z - this.resting.z) > 2.5) {
      this.resting = { ...at };
      this.restingTicks = 0;
      return;
    }
    const held = this.robots.some((robot) => {
      const from = robot.body.translation();
      return Math.hypot(from.x - at.x, from.z - at.z) < 3.5;
    });
    this.restingTicks = held ? this.restingTicks + 1 : 0;
    if (this.restingTicks < JAM_TICKS) return;
    this.restingTicks = 0;
    const length = Math.hypot(at.x, at.z) || 1;
    this.ball.setLinvel(vec((-at.x / length) * 9, 13, (-at.z / length) * 9), true);
  }

  private updatePads(): void {
    ARENA_PADS.forEach(([x, z], index) => {
      const reload = this.padReload[index] ?? 0;
      if (reload > 0) {
        this.padReload[index] = reload - 1;
        return;
      }
      const taker = this.robots.find((robot) => {
        const at = robot.body.translation();
        return robot.fuel < 99 && at.y < 1.6 && Math.hypot(at.x - x, at.z - z) < PAD_RADIUS;
      });
      if (!taker) return;
      taker.fuel = 100;
      this.padReload[index] = PAD_RELOAD_TICKS;
    });
  }

  private buildField(): void {
    const { halfLength: hx, halfWidth: hz, corner, wallHeight: top, goalHalfWidth: gw, goalHeight: gh, goalDepth: gd } = ARENA;
    const thick = 2;
    const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number) =>
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(sx, sy, sz).setTranslation(x, y, z).setFriction(0.4).setRestitution(0.5),
      );
    box(0, -thick, 0, hx + 12, thick, hz + 8);
    box(0, top + thick, 0, hx + 12, thick, hz + 8);
    for (const side of [-1, 1]) {
      box(0, top / 2, side * (hz + thick), hx + 4, top / 2, thick);
      const endLength = (hz + 2 - gw) / 2;
      for (const half of [-1, 1]) {
        box(side * (hx + thick), top / 2, half * (gw + endLength), thick, top / 2, endLength);
        box(side * (hx + gd / 2), gh / 2, half * (gw + 0.5), gd / 2, gh / 2, 0.5);
      }
      box(side * (hx + thick), (top + gh) / 2, 0, thick, (top - gh) / 2, gw);
      for (const half of [-1, 1]) {
        this.world.createCollider(
          RAPIER.ColliderDesc.cylinder(gh / 2, 0.5).setTranslation(side * (hx + 0.2), gh / 2, half * (gw + 0.4)).setFriction(0).setRestitution(0.5),
        );
      }
      box(side * (hx + gd + 1), gh / 2, 0, 1, gh / 2, gw + 1);
      box(side * (hx + gd / 2), gh + 0.5, 0, gd / 2, 0.5, gw + 1);
    }

    // Walls across the corners.
    const cornerLength = Math.SQRT1_2 * corner;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const offset = Math.SQRT1_2 * thick;
        const angle = (sx * sz * Math.PI) / 4;
        this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(cornerLength + 1, top / 2, thick)
            .setTranslation(sx * (hx - corner / 2 + offset), top / 2, sz * (hz - corner / 2 + offset))
            .setRotation({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
            .setFriction(0.4)
            .setRestitution(0.5),
        );
      }
    }

    for (const [a, b] of rampLines()) this.ramp(a, b);
  }

  /** A slope along the foot of a wall. The field is on the left when looking from a to b. */
  private ramp(a: readonly [number, number], b: readonly [number, number]): void {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = (b[1] - a[1]) / length;
    const nz = -(b[0] - a[0]) / length;
    const size = ARENA.rampSize;
    const points: number[] = [];
    const along = [(b[0] - a[0]) / length, (b[1] - a[1]) / length] as const;
    for (const [[x, z], inwards] of [
      [a, 1],
      [b, -1],
    ] as const) {
      // Next to a goal the slope runs out flat, so nobody gets caught on its end.
      const taper = Math.abs(z) < ARENA.goalHalfWidth + 1 ? size * 1.6 * inwards : 0;
      points.push(x, 0, z, x + along[0] * taper, size, z + along[1] * taper, x + nx * size, 0, z + nz * size);
    }
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(points));
    if (hull) this.world.createCollider(hull.setFriction(0.2).setRestitution(0.4));
  }
}

/** The wall feet that carry a slope, all with the field on the same side. */
export function rampLines(): Array<[readonly [number, number], readonly [number, number]]> {
  const { halfLength: hx, halfWidth: hz, corner: c, goalHalfWidth: gw } = ARENA;
  const quarter: Array<readonly [number, number]> = [
    [hx, gw + 0.4],
    [hx, hz - c],
    [hx - c, hz],
    [-(hx - c), hz],
    [-hx, hz - c],
    [-hx, gw + 0.4],
  ];
  const half = quarter.slice(1).map((point, index) => [quarter[index] ?? point, point] as [typeof point, typeof point]);
  return [...half, ...half.map(([a, b]) => [[-a[0], -a[1]], [-b[0], -b[1]]] as [typeof a, typeof b])];
}
