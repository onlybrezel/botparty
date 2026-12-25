import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import {
  ARENA,
  ArenaItem,
  ArenaMode,
  ArenaPhase,
  decodeArenaInput,
  decodeArenaSnapshot,
  encodeArenaInput,
  type ArenaInput,
  type ArenaItemValue,
  type ArenaModeValue,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { Room, type Guest } from './room.js';
import { ArenaWorld, NO_INPUT } from './world.js';

before(() => ArenaWorld.load());

function guest(name = 'Test', member = false) {
  const messages: ArenaServerMessage[] = [];
  const snapshots: Uint8Array[] = [];
  const entry: Guest = {
    name,
    member,
    send: (message) => void messages.push(message),
    sendSnapshot: (bytes) => void snapshots.push(bytes),
  };
  return { entry, messages, snapshots };
}

test('bots play full matches, score and stay inside the arena', () => {
  const room = new Room(1);
  const viewer = guest();
  room.enter(viewer.entry);
  let resting = 0;
  const tilted: number[] = [];
  let last = { x: 0, z: 0 };
  for (let tick = 0; tick < 5 * 60 * ARENA.tickRate; tick += 1) {
    room.step();
    const at = room.world.ball.translation();
    const moved = Math.hypot(at.x - last.x, at.z - last.z) > 2.5;
    resting = moved || room.phase !== ArenaPhase.Play ? 0 : resting + 1;
    if (moved) last = { x: at.x, z: at.z };
    assert.ok(resting < 12 * ARENA.tickRate, 'the ball is stuck');
    room.world.robots.forEach((robot, index) => {
      const { x, z } = robot.body.rotation();
      // A wrecked robot may lie anywhere until it is replaced.
      const lies = robot.wreckedTicks === 0 && 1 - 2 * (x * x + z * z) < 0.5;
      tilted[index] = lies ? (tilted[index] ?? 0) + 1 : 0;
      assert.ok((tilted[index] ?? 0) < ARENA.tickRate, 'a robot stays on its side');
    });
    for (const body of [room.world.ball, ...room.world.robots.map((robot) => robot.body)]) {
      const { x, y, z } = body.translation();
      assert.ok(Math.abs(x) < ARENA.halfLength + ARENA.goalDepth + 1, `x ${x}`);
      assert.ok(Math.abs(z) < ARENA.halfWidth + 1, `z ${z}`);
      assert.ok(y > -0.5 && y < ARENA.wallHeight + 1, `y ${y}`);
    }
  }
  const goals = viewer.messages.filter((message) => message.t === 'goal');
  console.log(`goals ${goals.length}, own ${goals.filter((goal) => goal.own).length}`);
  assert.ok(goals.length > 0);
  room.close();
});

test('people fill both teams evenly and hand their robot back', () => {
  const room = new Room(1);
  const people = Array.from({ length: 7 }, (_, index) => guest(`P${index}`));
  for (const person of people) room.enter(person.entry);
  const seated = people.map((person) => room.sit(person.entry));
  assert.deepEqual(seated, [true, true, true, true, true, true, false]);
  assert.deepEqual(people.slice(0, 2).map((person) => (room.seatOf(person.entry) ?? 0) % 2), [0, 1]);
  room.exit(people[0]!.entry);
  assert.equal(room.freeSeats, 1);
  assert.equal(room.sit(people[6]!.entry), true);
  room.close();
});

test('everybody sees who plays and what is said', () => {
  const room = new Room(1);
  const [anna, viewer] = [guest('anna', true), guest()];
  room.enter(viewer.entry);
  room.enter(anna.entry);
  room.say(anna.entry, 0);
  room.sit(anna.entry);
  const players = viewer.messages.findLast((message) => message.t === 'players')!.players;
  assert.deepEqual(players[0], { seat: 0, name: 'anna', bot: false, member: true, goals: 0, wrecks: 0 });
  assert.equal(players[1]!.bot, true);
  const said = () => viewer.messages.filter((message) => message.t === 'say');
  for (const phrase of [99, -1, 0.5, 'x' as unknown as number, 1, 2]) room.say(anna.entry, phrase);
  assert.deepEqual(said(), [{ t: 'say', seat: 0, phrase: 1 }], 'only known phrases, one at a time, only from players');
  for (let tick = 0; tick < 1.5 * ARENA.tickRate; tick += 1) room.step();
  room.say(anna.entry, 2);
  assert.equal(said().length, 2);
  room.close();
});

test('a person drives and is replaced when nothing is pressed', () => {
  const room = new Room(1);
  const person = guest();
  room.enter(person.entry);
  room.sit(person.entry);
  for (let tick = 0; tick < 4 * ARENA.tickRate; tick += 1) {
    room.input(person.entry, { throttle: 1, steer: 0, jump: false, boost: false, use: false });
    room.step();
  }
  const last = person.snapshots.at(-1)!;
  const snapshot = decodeArenaSnapshot(last.slice().buffer);
  assert.ok(snapshot && snapshot.robots[0]!.p[0] > -14, 'moved towards the other goal');
  room.input(person.entry, { throttle: 0, steer: 0, jump: false, boost: false, use: false });
  // Only time in play counts, and every goal interrupts it.
  for (let tick = 0; tick < 600 * ARENA.tickRate && room.seatOf(person.entry) !== null; tick += 1) room.step();
  assert.equal(room.seatOf(person.entry), null);
  assert.ok(person.messages.some((message) => message.t === 'idle'));
  room.close();
});

test('keys count as released a second after the browser went quiet', () => {
  const room = new Room(1);
  const person = guest();
  room.enter(person.entry);
  room.sit(person.entry);
  const robot = room.world.robots[room.seatOf(person.entry)!]!;
  while (room.phase !== ArenaPhase.Play) room.step();
  const held = { throttle: 1, steer: 0, jump: false, boost: true, use: false };
  room.input(person.entry, held);
  for (let tick = 0; tick < 0.9 * ARENA.tickRate; tick += 1) room.step();
  assert.deepEqual(robot.input, held, 'a short gap changes nothing');
  room.input(person.entry, held);
  for (let tick = 0; tick < 1.1 * ARENA.tickRate; tick += 1) room.step();
  assert.deepEqual(robot.input, NO_INPUT);
  room.input(person.entry, held);
  room.step();
  assert.deepEqual(robot.input, held);
  room.close();
});

test('input survives the way over the network and rejects nonsense', () => {
  const input = { throttle: -1, steer: 0.5, jump: true, boost: false, use: false };
  assert.deepEqual(decodeArenaInput(encodeArenaInput(input)), input);
  assert.equal(decodeArenaInput(new Uint8Array([1, 2])), null);
  assert.equal(decodeArenaInput(new Uint8Array([255, 0, 0])), null);
});

test('a robot can turn away while pushing against a wall', () => {
  const world = new ArenaWorld();
  world.robots.forEach((robot, index) => robot.place(-25 + index * 3, -12, 0));
  const robot = world.robots[0]!;
  robot.place(-10, 17, -Math.PI / 2);
  for (let tick = 0; tick < 90; tick += 1) {
    robot.input = { throttle: 1, steer: tick < 60 ? 0 : 1, jump: false, boost: false, use: false };
    world.step(true);
  }
  assert.ok(Math.abs(robot.yaw + Math.PI / 2) > 0.8, `yaw ${robot.yaw}`);
  world.free();
});

const alone = () => {
  const world = new ArenaWorld();
  world.robots.forEach((robot, index) => robot.place(-28 + index * 3, -12, 0));
  world.ball.setTranslation({ x: 0, y: 1.3, z: -14 }, true);
  return world;
};
const run = (world: ArenaWorld, seat: number, ticks: number, input: Partial<ArenaInput>) => {
  for (let tick = 0; tick < ticks; tick += 1) {
    world.robots[seat]!.input = { ...NO_INPUT, ...input };
    world.step(true);
  }
};

test('full boost wrecks an opponent, normal speed and team mates do not', () => {
  for (const [other, boost, wrecked] of [
    [1, true, true],
    [1, false, false],
    [2, true, false],
  ] as const) {
    const world = alone();
    world.robots[0]!.place(-20, 5, 0);
    world.robots[0]!.fuel = 100;
    world.robots[other]!.place(0, 5, 0);
    for (let tick = 0; tick < 120 && world.events.length === 0; tick += 1) run(world, 0, 1, { throttle: 1, boost });
    assert.equal(world.robots[other]!.wreckedTicks > 0, wrecked, `seat ${other}, boost ${boost}`);
    if (wrecked) {
      run(world, 0, 4 * ARENA.tickRate, {});
      assert.equal(world.robots[other]!.wreckedTicks, 0);
      assert.ok(world.robots[other]!.body.isEnabled());
    }
    world.free();
  }
});

test('a flip turns once around and lands on the tracks', () => {
  for (const input of [{ throttle: 1 }, { throttle: -1 }, { steer: 1 }]) {
    const world = alone();
    const robot = world.robots[0]!;
    robot.place(0, 5, 0);
    run(world, 0, 2, { jump: true });
    run(world, 0, 8, {});
    run(world, 0, 1, { ...input, jump: true });
    let lowest = 1;
    for (let tick = 0; tick < 90; tick += 1) {
      run(world, 0, 1, {});
      const { x, z } = robot.body.rotation();
      lowest = Math.min(lowest, 1 - 2 * (x * x + z * z));
    }
    const { x, z } = robot.body.rotation();
    assert.ok(lowest < -0.8, `upside down once, ${lowest}`);
    assert.ok(1 - 2 * (x * x + z * z) > 0.95 && robot.grounded, 'back on its tracks');
    world.free();
  }
});

test('every power-up does its job', () => {
  const world = alone();
  const [own, other] = [world.robots[0]!, world.robots[1]!];
  const use = (item: ArenaItemValue) => {
    own.item = item;
    run(world, 0, 1, {});
    run(world, 0, 1, { use: true });
    assert.equal(own.item, ArenaItem.None);
  };
  own.place(-10, 5, 0);
  other.place(20, -5, Math.PI);
  world.ball.setTranslation({ x: -4, y: 1.3, z: 5 }, true);
  use(ArenaItem.Magnet);
  run(world, 0, 100, { throttle: 0.7, steer: 0.4 });
  const gap = () => Math.hypot(...(['x', 'y', 'z'] as const).map((axis) => world.ball.translation()[axis] - own.body.translation()[axis]));
  assert.ok(gap() < 4, `the ball sticks, ${gap()}`);
  run(world, 0, 1, { use: true });
  run(world, 0, 20, {});
  assert.ok(gap() > 6, `the ball is shot, ${gap()}`);

  own.place(-10, 5, 0);
  other.place(-4, 5, Math.PI);
  use(ArenaItem.Glove);
  assert.ok(other.body.linvel().x > 15, 'the glove hits');

  use(ArenaItem.Ice);
  assert.ok(other.frozenTicks > 0 && world.robots[2]!.frozenTicks === 0, 'only opponents slip');

  own.place(-10, 5, 0);
  other.place(-4, 5, Math.PI);
  use(ArenaItem.Giant);
  assert.ok(own.scale > 1);
  run(world, 0, 60, { throttle: 1 });
  assert.ok(other.wreckedTicks > 0, 'a giant wrecks by driving');
  run(world, 0, 8 * ARENA.tickRate, {});
  assert.equal(own.scale, 1);
  world.free();
});

test('special rounds change the balls and the gravity', () => {
  const world = new ArenaWorld();
  world.reset(ArenaMode.TwoBalls);
  assert.equal(world.balls.length, 2);
  world.balls[1]!.setTranslation({ x: -ARENA.halfLength - 2, y: 1.4, z: 0 }, true);
  assert.equal(world.goal(), 1);
  const fall = (mode: ArenaModeValue) => {
    world.reset(mode);
    world.ball.setTranslation({ x: 0, y: 10, z: 0 }, true);
    for (let tick = 0; tick < 30; tick += 1) world.step(false);
    return 10 - world.ball.translation().y;
  };
  assert.ok(fall(ArenaMode.Normal) > 2 * fall(ArenaMode.LowGravity));
  assert.equal(world.balls.length, 1);
  world.free();
});
