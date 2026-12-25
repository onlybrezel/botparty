import { getRoomStatus, type RoomStatusInput } from './room-status';

const free: RoomStatusInput = {
  robotName: 'Rover One',
  offline: false,
  restriction: null,
  access: 'open',
  connection: 'open',
  reconnectSeconds: null,
  stoppedBy: null,
  stoppedByMe: false,
  canReset: false,
  signedIn: true,
  queueEnabled: true,
  drivingAllowed: true,
  isDriver: false,
  driverName: null,
  turnLeftMs: null,
  waitingPosition: 0,
  maxTurnTimeMs: 60_000,
  turnJustEnded: false,
  placeLost: false,
};

describe('getRoomStatus', () => {
  it.each<[string, Partial<RoomStatusInput>, string, string | undefined]>([
    ['guest', { signedIn: false, drivingAllowed: false }, 'Sign in to drive this robot.', 'Sign in to drive'],
    ['free', {}, 'Nobody is driving.', 'Drive this robot'],
    ['in use', { driverName: 'alice', turnLeftMs: 42_000 }, 'alice is driving', 'Get in line'],
    [
      'waiting',
      { driverName: 'alice', turnLeftMs: 20_000, waitingPosition: 2 },
      'You are 2nd in line',
      'Leave line',
    ],
    ['next', { driverName: 'alice', turnLeftMs: 5000, waitingPosition: 1 }, 'You are next in line', 'Leave line'],
    ['own turn', { isDriver: true, turnLeftMs: 58_000 }, 'Your turn', 'End turn'],
    ['place lost', { placeLost: true, driverName: 'bob' }, 'You lost your place because the connection was gone for too long.', 'Get in line'],
    ['turn over', { turnJustEnded: true, driverName: 'bob' }, 'Your turn is over.', 'Drive again'],
    [
      'stopped',
      { stoppedBy: 'alice' },
      'Stopped by alice. Only the owner or a moderator can allow driving again.',
      undefined,
    ],
    [
      'stopped by yourself',
      { stoppedBy: 'alice', stoppedByMe: true },
      'You stopped the robot. Only the owner or a moderator can allow driving again.',
      undefined,
    ],
    ['stopped for the owner', { stoppedBy: 'alice', canReset: true }, 'Stopped by alice.', 'Allow driving again'],
    ['connection lost', { connection: 'lost' }, 'Connection lost. Reconnecting…', undefined],
    [
      'server restart',
      { connection: 'lost', reconnectSeconds: 9 },
      'Connection lost. Reconnecting in 9 s.',
      undefined,
    ],
    ['offline', { offline: true }, 'Rover One is offline.', 'See live robots'],
    ['password', { access: 'password' }, 'This room needs a password.', undefined],
    ['not invited', { access: 'denied' }, 'Only invited people can enter this room.', 'See live robots'],
    ['invited, but signed out', { access: 'invited' }, 'You are invited. Sign in to enter this room.', 'Sign in'],
    ['closed', { access: 'closed' }, 'This room was closed.', 'See live robots'],
    ['banned', { restriction: { action: 'BAN', expiresAt: null } }, 'You are banned from this room.', 'See live robots'],
    [
      'muted',
      { restriction: { action: 'TIMEOUT', expiresAt: null } },
      "You can't chat or drive right now.",
      undefined,
    ],
    ['no queue', { queueEnabled: false, isDriver: true }, 'Everyone can drive.', undefined],
    ['driving off', { drivingAllowed: false }, 'Driving is turned off for this robot.', undefined],
  ])('%s', (_name, change, text, label) => {
    const status = getRoomStatus({ ...free, ...change });
    expect(status.text).toBe(text);
    expect(status.action?.label).toBe(label);
  });

  it('gives the times next to the text', () => {
    expect(getRoomStatus({ ...free, isDriver: true, turnLeftMs: 58_000 }).turnLeftMs).toBe(58_000);
    const alice = { ...free, driverName: 'alice', turnLeftMs: 20_000 };
    expect(getRoomStatus(alice).detail).toBe('0:20 left');
    expect(getRoomStatus({ ...alice, waitingPosition: 2 }).detail).toBe('About 1 minute. alice is driving. Keep this page open to keep your place.');
    expect(getRoomStatus({ ...alice, waitingPosition: 4 }).detail).toBe('About 3 minutes. alice is driving. Keep this page open to keep your place.');
  });

  it.each([
    [3, '3rd'],
    [11, '11th'],
    [22, '22nd'],
  ])('counts place %i as %s', (waitingPosition, text) => {
    expect(getRoomStatus({ ...free, waitingPosition }).text).toBe(`You are ${text} in line`);
  });
});
