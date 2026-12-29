import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { WS_EVENTS, WS_PROTOCOL_VERSION } from '../packages/shared/dist/constants/index.js';

// Installed robots use these names. They must not change without a new protocol version.
const ROBOT_EVENTS = {
  ERROR: 'error',
  ROBOT_CLAIM: 'robot:claim',
  ROBOT_HEARTBEAT: 'robot:heartbeat',
  ROBOT_TELEMETRY: 'robot:telemetry',
  ROBOT_ACTIONS_PULL: 'robot:actions:pull',
  ROBOT_ACTIONS: 'robot:actions',
  CONTROL_COMMAND: 'control:command',
  CONTROL_ACK: 'control:ack',
  CONTROL_EMERGENCY_STOP: 'control:emergency-stop',
  SERVER_SHUTDOWN: 'server:shutdown',
};
const root = resolve(import.meta.dirname, '..');

function clientFolder() {
  if (process.env.BOTPARTY_CLIENT_DIR) return process.env.BOTPARTY_CLIENT_DIR;
  // Next to the main checkout, also when this is a worktree somewhere else.
  const git = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  return resolve(dirname(git.trim()), '../botparty-client');
}

test('keeps the protocol version and event names of installed robots', () => {
  assert.equal(WS_PROTOCOL_VERSION, 1);
  assert.deepEqual({ ...WS_EVENTS, ...ROBOT_EVENTS }, { ...WS_EVENTS });
});

test('matches the event names in the robot client', (t) => {
  const file = resolve(clientFolder(), 'botparty_robot/ws_protocol.py');
  if (!existsSync(file)) return t.skip('no checkout of botparty-client');
  const names = readFileSync(file, 'utf8').match(/^WS_EVENTS[^{]*\{([\s\S]*?)^\}/m)?.[1] ?? '';
  const events = Object.fromEntries([...names.matchAll(/"([A-Z_]+)"\s*:\s*"([^"]+)"/g)].map(([, name, value]) => [name, value]));
  assert.deepEqual({ ...events, ...ROBOT_EVENTS }, events);
});
