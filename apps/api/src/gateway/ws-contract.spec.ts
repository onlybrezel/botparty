import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { WS_EVENTS, WS_PROTOCOL_VERSION } from '@botparty/shared';

function parsePythonWsEvents(source: string): Record<string, string> {
  const dictMatch = source.match(/WS_EVENTS(?:\s*:[^=]+)?\s*=\s*\{([\s\S]*?)^\}/m);
  if (!dictMatch) {
    throw new Error('Unable to locate WS_EVENTS in Python protocol file');
  }

  const dictBody = dictMatch[1];
  if (typeof dictBody !== 'string') {
    throw new Error('Unable to parse WS_EVENTS body from Python protocol file');
  }

  return Object.fromEntries(
    Array.from(dictBody.matchAll(/"([A-Z_]+)"\s*:\s*"([^"]+)"/g), (match) => [match[1], match[2]]),
  );
}

const clientProtocolFile = process.env['BOTPARTY_CLIENT_PROTOCOL_FILE']
  ? path.resolve(process.env['BOTPARTY_CLIENT_PROTOCOL_FILE'])
  : path.resolve(__dirname, '../../../../../botparty-client/botparty_robot/ws_protocol.py');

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

describe('Robot websocket contract', () => {
  it('keeps the protocol version and event names of installed robots', () => {
    expect(WS_PROTOCOL_VERSION).toBe(1);
    expect(WS_EVENTS).toMatchObject(ROBOT_EVENTS);
  });

  // Only where the client repository is checked out next to this one.
  (existsSync(clientProtocolFile) ? it : it.skip)('matches the event names in the client repository', () => {
    expect(parsePythonWsEvents(readFileSync(clientProtocolFile, 'utf-8'))).toMatchObject(ROBOT_EVENTS);
  });
});
