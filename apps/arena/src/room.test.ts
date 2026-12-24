import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import {
  ARENA,
  ArenaPhase,
  decodeArenaInput,
  decodeArenaSnapshot,
  encodeArenaInput,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { Room, type Guest } from './room.js';
import { ArenaWorld } from './world.js';

before(() => ArenaWorld.load());

function guest(name = 'Test') {
  const messages: ArenaServerMessage[] = [];
  const snapshots: Uint8Array[] = [];
  const entry: Guest = {
    name,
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
      tilted[index] = 1 - 2 * (x * x + z * z) < 0.5 ? (tilted[index] ?? 0) + 1 : 0;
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

test('a person drives and is replaced when nothing is pressed', () => {
  const room = new Room(1);
  const person = guest();
  room.enter(person.entry);
  room.sit(person.entry);
  for (let tick = 0; tick < 4 * ARENA.tickRate; tick += 1) {
    room.input(person.entry, { throttle: 1, steer: 0, jump: false, boost: false });
    room.step();
  }
  const last = person.snapshots.at(-1)!;
  const snapshot = decodeArenaSnapshot(last.slice().buffer);
  assert.ok(snapshot && snapshot.robots[0]!.p[0] > -14, 'moved towards the other goal');
  room.input(person.entry, { throttle: 0, steer: 0, jump: false, boost: false });
  for (let tick = 0; tick < 150 * ARENA.tickRate; tick += 1) room.step();
  assert.equal(room.seatOf(person.entry), null);
  assert.ok(person.messages.some((message) => message.t === 'idle'));
  room.close();
});

test('input survives the way over the network and rejects nonsense', () => {
  const input = { throttle: -1, steer: 0.5, jump: true, boost: false };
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
    robot.input = { throttle: 1, steer: tick < 60 ? 0 : 1, jump: false, boost: false };
    world.step(true);
  }
  assert.ok(Math.abs(robot.yaw + Math.PI / 2) > 0.8, `yaw ${robot.yaw}`);
  world.free();
});
