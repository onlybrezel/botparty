import RAPIER from '@dimforge/rapier3d-compat';
import {
  ARENA,
  ARENA_CRATES,
  ARENA_PADS,
  ArenaItem,
  ArenaMode,
  arenaBallRadius,
  arenaTeamOf,
  type ArenaInput,
  type ArenaItemValue,
  type ArenaModeValue,
  type ArenaTeam,
} from '@botparty/shared/arena';

const DT = 1 / ARENA.tickRate;
const GRAVITY = 25;
const LOW_GRAVITY = 9;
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
const CRATE_RELOAD_TICKS = 9 * ARENA.tickRate;
const WRECK_TICKS = 3 * ARENA.tickRate;
/** Nobody is wrecked again right after coming back. */
const SAFE_TICKS = 1.5 * ARENA.tickRate;
const RAM_SPEED = 20;
const GIANT_RAM_SPEED = 9;
const FLIP_TICKS = 32;
const PUNCH_TICKS = 18;
const PUNCH_RANGE = 8.5;
const MAGNET_RANGE = 10;
const EFFECT_TICKS = {
  magnet: 3.5 * ARENA.tickRate,
  frozen: 3.2 * ARENA.tickRate,
  giant: 7 * ARENA.tickRate,
} as const;

type Vec = { x: number; y: number; z: number };

export const vec = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
const approach = (value: number, target: number, step: number) =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);

/** One bit for each place where something is ready. */
const maskOf = (reloads: number[]) =>
  reloads.reduce((mask, reload, index) => (reload === 0 ? mask | (1 << index) : mask), 0);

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

export const NO_INPUT: ArenaInput = { throttle: 0, steer: 0, jump: false, boost: false, use: false };

export class Robot {
  readonly team: ArenaTeam;
  input: ArenaInput = NO_INPUT;
  fuel = 40;
  boosting = false;
  grounded = false;
  forward = vec(1);
  item: ArenaItemValue = ArenaItem.None;
  magnetTicks = 0;
  frozenTicks = 0;
  giantTicks = 0;
  punchTicks = 0;
  wreckedTicks = 0;
  safeTicks = 0;
  /** Speed before the last collision. */
  impact = vec();
  scale = 1;
  private useHeld = false;
  private flipTicks = 0;
  private flipAxis = vec();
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
    this.magnetTicks = this.frozenTicks = this.punchTicks = this.wreckedTicks = this.flipTicks = 0;
    this.resize(0);
    this.body.setEnabled(true);
    this.body.setTranslation(vec(x, ARENA.robotHalf.y + 0.02, z), true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel(vec(), true);
    this.body.setAngvel(vec(), true);
    this.forward = vec(Math.cos(yaw), 0, -Math.sin(yaw));
    this.input = NO_INPUT;
    this.fuel = 40;
    this.boosting = false;
  }

  /** Twice the size for a while, or back to normal with 0. */
  resize(giantTicks: number): void {
    this.giantTicks = giantTicks;
    const scale = giantTicks > 0 ? ARENA.giantScale : 1;
    if (scale === this.scale) return;
    const at = this.body.translation();
    this.body.setTranslation(vec(at.x, at.y + (scale - this.scale) * ARENA.robotHalf.y, at.z), true);
    this.scale = scale;
    this.collider.setShape(robotShape(scale));
    this.collider.setMass(scale > 1 ? 6 : 1.6);
  }

  wreck(): void {
    this.resize(0);
    this.item = ArenaItem.None;
    this.magnetTicks = this.frozenTicks = this.punchTicks = this.flipTicks = 0;
    this.wreckedTicks = WRECK_TICKS;
    this.boosting = false;
    this.body.setEnabled(false);
  }

  /** True in the moment the button goes down. */
  wantsUse(): boolean {
    const pressed = this.input.use && !this.useHeld;
    this.useHeld = this.input.use;
    return pressed;
  }

  age(): void {
    if (this.magnetTicks > 0) this.magnetTicks -= 1;
    if (this.frozenTicks > 0) this.frozenTicks -= 1;
    if (this.punchTicks > 0) this.punchTicks -= 1;
    if (this.safeTicks > 0) this.safeTicks -= 1;
    if (this.giantTicks > 0) this.resize(this.giantTicks - 1);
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
      ARENA.robotHalf.y * this.scale + 0.3,
      true,
      RAPIER.QueryFilterFlags.ONLY_FIXED,
    );
    this.grounded = floor !== null && floor.normal.y > 0.3;
    const normal: Vec = this.grounded && floor ? floor.normal : vec(0, 1);
    const velocity = { ...body.linvel() };
    const frozen = this.frozenTicks > 0;

    if (this.grounded) {
      const speed = dot(velocity, forward);
      const slip = dot(velocity, right);
      const target = input.throttle * DRIVE_SPEED;
      // Above driving speed the robot only rolls out, so a boost is felt for a moment.
      const rate = Math.abs(speed) > DRIVE_SPEED && speed * target >= 0 ? 9 : DRIVE_ACCELERATION * (frozen ? 0.25 : 1);
      const change = approach(speed, target, rate * DT) - speed;
      const grip = slip * (1 - Math.exp(-(frozen ? 0.5 : 9) * DT));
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
        this.airJump = false;
        const ahead = Math.abs(input.throttle) > 0.3 ? Math.sign(input.throttle) : 0;
        const aside = Math.abs(input.steer) > 0.5 ? Math.sign(input.steer) : 0;
        if (ahead === 0 && aside === 0) {
          velocity.y = Math.max(velocity.y, 0) + JUMP_SPEED * 0.8;
        } else {
          // A flip: a jump towards the pressed direction with one turn around itself.
          const x = Math.cos(this.yaw) * ahead + Math.sin(this.yaw) * aside;
          const z = -Math.sin(this.yaw) * ahead + Math.cos(this.yaw) * aside;
          const length = Math.hypot(x, z);
          velocity.x += (x / length) * 9;
          velocity.z += (z / length) * 9;
          velocity.y = Math.max(velocity.y, 0) + JUMP_SPEED * 0.35;
          this.flipAxis = vec(z / length, 0, -x / length);
          this.flipTicks = FLIP_TICKS;
        }
      }
    }
    this.jumpHeld = input.jump;
    body.setLinvel(velocity, true);
    this.impact = velocity;
    if (this.hitCooldown > 0) this.hitCooldown -= 1;

    if (this.flipTicks > 0) {
      this.flipTicks -= 1;
      this.tiltedTicks = 0;
      const spin = (Math.PI * 2) / (FLIP_TICKS * DT);
      body.setAngvel(vec(this.flipAxis.x * spin, 0, this.flipAxis.z * spin), true);
      return;
    }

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
  }

  /** Gives the ball an extra push, so a fast robot shoots instead of only shoving. */
  kick(ball: RAPIER.RigidBody): number {
    if (this.hitCooldown > 0 || this.magnetTicks > 0) return 0;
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
    const push = Math.min(relative, 34) * (this.flipTicks > 0 ? 0.85 : 0.55) * (this.scale > 1 ? 1.25 : 1);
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

// Round from above, so a robot can always turn away from a wall.
const robotShape = (scale: number) =>
  new RAPIER.RoundCylinder((ARENA.robotHalf.y - 0.25) * scale, 0.7 * scale, 0.25 * scale);

export type WorldEvent =
  | { t: 'wreck'; seat: number; by: number; at: Vec }
  | { t: 'use'; seat: number; item: ArenaItemValue };

const SPOTS = [
  [15, 7],
  [15, -7],
  [25, 0],
] as const;

export interface Hit {
  seat: number;
  power: number;
  at: Vec;
}

export class ArenaWorld {
  readonly robots: Robot[] = [];
  readonly events: WorldEvent[] = [];
  mode: ArenaModeValue = ArenaMode.Normal;
  private readonly world = new RAPIER.World(vec(0, -GRAVITY, 0));
  private readonly ballParts: Array<{ body: RAPIER.RigidBody; collider: RAPIER.Collider; resting: Vec; restingTicks: number }>;
  private readonly padReload = ARENA_PADS.map(() => 0);
  private readonly crateReload = ARENA_CRATES.map(() => 0);

  static async load(): Promise<void> {
    await RAPIER.init();
  }

  constructor() {
    this.world.timestep = DT;
    this.buildField();
    this.ballParts = [0, 1].map(() => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setLinearDamping(0.22).setAngularDamping(0.5),
      );
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.ball(ARENA.ballRadius).setMass(0.35).setRestitution(0.72).setFriction(0.35),
        body,
      );
      return { body, collider, resting: vec(), restingTicks: 0 };
    });
    for (let seat = 0; seat < ARENA.seats; seat += 1) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true),
      );
      const collider = this.world.createCollider(
        new RAPIER.ColliderDesc(robotShape(1))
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

  /** The balls in play. */
  get balls(): RAPIER.RigidBody[] {
    return this.ballParts.slice(0, this.mode === ArenaMode.TwoBalls ? 2 : 1).map((part) => part.body);
  }

  get ball(): RAPIER.RigidBody {
    return (this.ballParts[0] as { body: RAPIER.RigidBody }).body;
  }

  /** Everybody back to the kick-off positions. */
  reset(mode: ArenaModeValue = ArenaMode.Normal): void {
    this.mode = mode;
    this.world.gravity = vec(0, mode === ArenaMode.LowGravity ? -LOW_GRAVITY : -GRAVITY, 0);
    const radius = arenaBallRadius(mode);
    const two = mode === ArenaMode.TwoBalls;
    this.ballParts.forEach((part, index) => {
      const { body, collider } = part;
      body.setEnabled(index === 0 || two);
      collider.setRadius(radius);
      collider.setMass(mode === ArenaMode.BigBall ? 0.6 : 0.35);
      body.setTranslation(vec(0, radius + 0.05, two ? (index === 0 ? 4.5 : -4.5) : 0), true);
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      body.setLinvel(vec(), true);
      body.setAngvel(vec(), true);
      part.restingTicks = 0;
    });
    for (const robot of this.robots) this.spawn(robot, Math.floor(robot.seat / 2));
    this.padReload.fill(0);
    this.crateReload.fill(0);
  }

  get pads(): number {
    return maskOf(this.padReload);
  }

  get crates(): number {
    return maskOf(this.crateReload);
  }

  step(controlled: boolean): Hit[] {
    for (const robot of this.robots) {
      if (!controlled) robot.input = NO_INPUT;
      if (robot.wreckedTicks > 0) {
        robot.wreckedTicks -= 1;
        if (robot.wreckedTicks === 0) this.comeBack(robot);
        continue;
      }
      robot.age();
      if (robot.wantsUse()) this.use(robot);
      robot.drive(this.world);
      if (robot.magnetTicks > 0) this.pull(robot);
    }
    const hits: Hit[] = [];
    for (const { body, collider } of this.ballParts) {
      if (!body.isEnabled()) continue;
      for (const robot of this.robots) {
        if (robot.wreckedTicks > 0) continue;
        this.world.contactPair(robot.collider, collider, (manifold) => {
          if (manifold.numContacts() === 0) return;
          const power = robot.kick(body);
          if (power > 0) hits.push({ seat: robot.seat, power, at: { ...body.translation() } });
        });
      }
      const velocity = body.linvel();
      const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
      if (speed > BALL_MAX_SPEED) {
        const factor = BALL_MAX_SPEED / speed;
        body.setLinvel(vec(velocity.x * factor, velocity.y * factor, velocity.z * factor), true);
      }
    }
    if (controlled) this.freeJammedBalls();
    this.world.step();
    if (controlled) this.ram();
    this.updatePads();
    this.updateCrates();
    return hits;
  }

  /** The team that scored, if the whole ball is behind the line. */
  goal(): ArenaTeam | null {
    const line = ARENA.halfLength + ARENA.ballRadius;
    for (const ball of this.balls) {
      const { x } = ball.translation();
      if (Math.abs(x) > line) return x > 0 ? 0 : 1;
    }
    return null;
  }

  /** Throws everybody near the goal through the air. */
  blast(team: ArenaTeam): void {
    const center = vec(team === 0 ? ARENA.halfLength : -ARENA.halfLength);
    for (const robot of this.robots) {
      if (robot.wreckedTicks > 0) continue;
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

  private spawn(robot: Robot, spot: number): void {
    const [x, z] = SPOTS[spot] ?? SPOTS[2];
    const side = robot.team === 0 ? -1 : 1;
    robot.place(side * x, side * z, Math.atan2(side * z, -side * x));
  }

  /** After a wreck, on the kick-off position with the most room. */
  private comeBack(robot: Robot): void {
    const side = robot.team === 0 ? -1 : 1;
    const others = [
      ...this.balls,
      ...this.robots.filter((entry) => entry !== robot && entry.wreckedTicks === 0).map((entry) => entry.body),
    ].map((body) => body.translation());
    const room = SPOTS.map(([x, z]) => Math.min(...others.map((at) => Math.hypot(at.x - side * x, at.z - side * z))));
    this.spawn(robot, room.indexOf(Math.max(...room)));
    robot.safeTicks = SAFE_TICKS;
  }

  private use(robot: Robot): void {
    const at = robot.body.translation();
    const { forward } = robot;
    if (robot.magnetTicks > 0) {
      // Pressed again: the ball leaves as a shot.
      robot.magnetTicks = 0;
      for (const ball of this.balls) {
        const to = ball.translation();
        if (Math.hypot(to.x - at.x, to.y - at.y, to.z - at.z) > 5) continue;
        ball.setLinvel(vec(forward.x * 32, forward.y * 32 + 5, forward.z * 32), true);
      }
      return;
    }
    const { item } = robot;
    if (item === ArenaItem.None) return;
    robot.item = ArenaItem.None;
    this.events.push({ t: 'use', seat: robot.seat, item });
    if (item === ArenaItem.Magnet) robot.magnetTicks = EFFECT_TICKS.magnet;
    if (item === ArenaItem.Giant) robot.resize(EFFECT_TICKS.giant);
    if (item === ArenaItem.Ice) {
      for (const other of this.robots) {
        if (other.team !== robot.team && other.wreckedTicks === 0) other.frozenTicks = EFFECT_TICKS.frozen;
      }
    }
    if (item === ArenaItem.Glove) {
      robot.punchTicks = PUNCH_TICKS;
      for (const ball of this.balls) {
        const way = this.inFront(robot, ball);
        if (way) ball.setLinvel(vec(way.x * 38, way.y * 20 + 6, way.z * 38), true);
      }
      for (const other of this.robots) {
        if (other.team === robot.team || other.wreckedTicks > 0) continue;
        const way = this.inFront(robot, other.body);
        if (!way) continue;
        other.magnetTicks = 0;
        other.body.setLinvel(vec(way.x * 24, 9, way.z * 24), true);
      }
    }
  }

  /** The direction to a body the glove can reach. */
  private inFront(robot: Robot, body: RAPIER.RigidBody): Vec | null {
    const from = robot.body.translation();
    const to = body.translation();
    const way = vec(to.x - from.x, to.y - from.y, to.z - from.z);
    const distance = Math.hypot(way.x, way.y, way.z) || 1;
    if (distance > PUNCH_RANGE * robot.scale || dot(way, robot.forward) / distance < 0.75) return null;
    return vec(way.x / distance, way.y / distance, way.z / distance);
  }

  /** Draws the ball to a place in front of the robot and holds it there. */
  private pull(robot: Robot): void {
    const at = robot.body.translation();
    const own = robot.body.linvel();
    const reach = 1.3 * robot.scale + arenaBallRadius(this.mode);
    const goal = vec(at.x + robot.forward.x * reach, at.y + 0.5, at.z + robot.forward.z * reach);
    for (const ball of this.balls) {
      const to = ball.translation();
      const way = vec(goal.x - to.x, goal.y - to.y, goal.z - to.z);
      const distance = Math.hypot(way.x, way.y, way.z);
      if (distance > MAGNET_RANGE) continue;
      const speed = Math.min(24, distance * 11) / (distance || 1);
      const strength = distance < 2.5 ? 0.35 : 0.1;
      const now = ball.linvel();
      ball.setLinvel(
        vec(
          now.x + (own.x + way.x * speed - now.x) * strength,
          now.y + (own.y + way.y * speed - now.y) * strength,
          now.z + (own.z + way.z * speed - now.z) * strength,
        ),
        true,
      );
    }
  }

  /** A robot at full boost takes an opponent apart. A giant only has to drive into it. */
  private ram(): void {
    for (const robot of this.robots) {
      const giant = robot.scale > 1;
      if (robot.wreckedTicks > 0 || !(robot.boosting || giant)) continue;
      for (const other of this.robots) {
        if (other.team === robot.team || other.wreckedTicks > 0 || other.safeTicks > 0 || other.scale > 1) continue;
        const from = robot.body.translation();
        const to = other.body.translation();
        const way = vec(to.x - from.x, to.y - from.y, to.z - from.z);
        const distance = Math.hypot(way.x, way.y, way.z) || 1;
        if (distance > 4.5) continue;
        const speed = dot(robot.impact, way) / distance;
        if (speed < (giant ? GIANT_RAM_SPEED : RAM_SPEED)) continue;
        let touching = false;
        this.world.contactPair(robot.collider, other.collider, (manifold) => {
          touching ||= manifold.numContacts() > 0;
        });
        if (!touching) continue;
        other.wreck();
        robot.body.setLinvel(robot.impact, true);
        this.events.push({ t: 'wreck', seat: other.seat, by: robot.seat, at: { ...to } });
      }
    }
  }

  /** Robots pushing from both sides can hold a ball for minutes. Then it pops up towards the middle. */
  private freeJammedBalls(): void {
    for (const part of this.ballParts) {
      if (!part.body.isEnabled()) continue;
      const at = part.body.translation();
      if (Math.hypot(at.x - part.resting.x, at.z - part.resting.z) > 2.5) {
        part.resting = { ...at };
        part.restingTicks = 0;
        continue;
      }
      const held = this.robots.some((robot) => {
        const from = robot.body.translation();
        return robot.wreckedTicks === 0 && Math.hypot(from.x - at.x, from.z - at.z) < 4.5;
      });
      part.restingTicks = held ? part.restingTicks + 1 : 0;
      if (part.restingTicks < JAM_TICKS) continue;
      part.restingTicks = 0;
      const length = Math.hypot(at.x, at.z) || 1;
      part.body.setLinvel(vec((-at.x / length) * 9, 13, (-at.z / length) * 9), true);
    }
  }

  private updateCrates(): void {
    ARENA_CRATES.forEach(([x, z], index) => {
      const reload = this.crateReload[index] ?? 0;
      if (reload > 0) {
        this.crateReload[index] = reload - 1;
        return;
      }
      const taker = this.robots.find((robot) => {
        const at = robot.body.translation();
        return (
          robot.wreckedTicks === 0 &&
          robot.item === ArenaItem.None &&
          at.y < 2.6 &&
          Math.hypot(at.x - x, at.z - z) < PAD_RADIUS * robot.scale
        );
      });
      if (!taker) return;
      taker.item = (1 + Math.floor(Math.random() * 4)) as ArenaItemValue;
      this.crateReload[index] = CRATE_RELOAD_TICKS;
    });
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
        return robot.wreckedTicks === 0 && robot.fuel < 99 && at.y < 1.6 && Math.hypot(at.x - x, at.z - z) < PAD_RADIUS;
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
