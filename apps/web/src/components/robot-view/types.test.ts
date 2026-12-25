import { getOrCreateGuestSessionId, isMovement } from './types';

describe('movement names', () => {
  it('are the same as in the robot client', () => {
    for (const name of ['forward', 'F', 'turn-left', 'Arm Up', 'strafe_right', 'drive']) expect(isMovement(name)).toBe(true);
    for (const name of ['horn', 'speed', 'stop', 'lights_on', 'startup']) expect(isMovement(name)).toBe(false);
  });
});

describe('robot-view types', () => {
  it('persists and reuses the guest session id', () => {
    window.localStorage.removeItem('botparty.guestSessionId.v1');

    const first = getOrCreateGuestSessionId();
    const second = getOrCreateGuestSessionId();

    expect(first).toBe(second);
    expect(window.localStorage.getItem('botparty.guestSessionId.v1')).toBe(first);
  });
});
