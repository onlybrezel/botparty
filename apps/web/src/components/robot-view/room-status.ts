import { formatCountdown } from '@/lib/utils';
import type { Restriction } from './types';

export type RoomAccess = 'open' | 'checking' | 'password' | 'sign-in' | 'invited' | 'no-link' | 'denied' | 'closed';

export type RoomAction =
  | 'sign-in'
  | 'join'
  | 'leave'
  | 'end-turn'
  | 'reset'
  | 'other-robots';

export type RoomStatus = {
  text: string;
  /** Second, quieter line. */
  detail?: string;
  /** Only useful with a keyboard. */
  hint?: string;
  /** What is left of the own turn. */
  turnLeftMs?: number;
  action?: { type: RoomAction; label: string; orRegister?: boolean };
};

export type RoomStatusInput = {
  robotName: string;
  offline: boolean;
  restriction: Restriction | null;
  access: RoomAccess;
  connection: 'connecting' | 'open' | 'lost';
  /** Set when the server told us how long its restart takes. */
  reconnectSeconds: number | null;
  stoppedBy: string | null;
  stoppedByMe: boolean;
  canReset: boolean;
  signedIn: boolean;
  queueEnabled: boolean;
  drivingAllowed: boolean;
  isDriver: boolean;
  driverName: string | null;
  turnLeftMs: number | null;
  /** 1 is next, 0 is not waiting. */
  waitingPosition: number;
  maxTurnTimeMs: number;
  turnJustEnded: boolean;
  /** The line went on without this visitor while the connection was gone. */
  placeLost: boolean;
};

const OTHER_ROBOTS = { type: 'other-robots', label: 'See live robots' } as const;

const KEYBOARD_HINT = 'Arrow keys or WASD drive. Esc stops the robot for everyone.';

const SIGN_IN_TO_DRIVE: RoomStatus = {
  text: 'Sign in to drive this robot.',
  action: { type: 'sign-in', label: 'Sign in to drive', orRegister: true },
};

function place(position: number) {
  const ending = position % 100 >= 11 && position % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][position % 10] ?? 'th');
  return `${position}${ending}`;
}

function waitingTime(input: RoomStatusInput) {
  const waitMs = (input.turnLeftMs ?? 0) + (input.waitingPosition - 1) * input.maxTurnTimeMs;
  const minutes = Math.max(1, Math.round(waitMs / 60_000));
  const driver = input.driverName === null ? '' : ` ${input.driverName} is driving.`;
  return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.${driver}`;
}

/** The one line under the video and its one button. */
export function getRoomStatus(input: RoomStatusInput): RoomStatus {
  if (input.restriction?.action === 'BAN') {
    return { text: 'You are banned from this room.', action: OTHER_ROBOTS };
  }
  if (input.offline) return { text: `${input.robotName} is offline.`, action: OTHER_ROBOTS };

  switch (input.access) {
    case 'checking':
      return { text: 'Checking access…' };
    case 'password':
      return { text: 'This room needs a password.' };
    case 'sign-in':
      return {
        text: 'Only invited people can enter this room.',
        action: { type: 'sign-in', label: 'Sign in' },
      };
    case 'invited':
      return {
        text: 'You are invited. Sign in to enter this room.',
        action: { type: 'sign-in', label: 'Sign in', orRegister: true },
      };
    case 'no-link':
      return { text: 'Open the invite link you received to enter this room.', action: OTHER_ROBOTS };
    case 'denied':
      return { text: 'Only invited people can enter this room.', action: OTHER_ROBOTS };
    case 'closed':
      return { text: 'This room was closed.', action: OTHER_ROBOTS };
    case 'open':
      break;
  }

  if (input.connection === 'connecting') return { text: 'Connecting…' };
  if (input.connection === 'lost') {
    return {
      text:
        input.reconnectSeconds === null
          ? 'Connection lost. Reconnecting…'
          : `Connection lost. Reconnecting in ${input.reconnectSeconds} s.`,
    };
  }
  if (input.stoppedBy !== null) {
    return {
      text:
        (input.stoppedByMe ? 'You stopped the robot.' : `Stopped by ${input.stoppedBy}.`)
        + (input.canReset ? '' : ' Only the owner or a moderator can allow driving again.'),
      ...(input.canReset ? { action: { type: 'reset', label: 'Allow driving again' } } : {}),
    };
  }
  if (input.restriction) {
    const until = input.restriction.expiresAt
      ? ` until ${new Date(input.restriction.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : ' right now';
    return { text: `You can't chat or drive${until}.` };
  }
  if (!input.drivingAllowed) {
    return input.signedIn
      ? { text: 'Driving is turned off for this robot.' }
      : SIGN_IN_TO_DRIVE;
  }
  if (!input.queueEnabled) return { text: 'Everyone can drive.', hint: KEYBOARD_HINT };
  if (input.isDriver) {
    return {
      text: 'Your turn',
      ...(input.turnLeftMs === null ? {} : { turnLeftMs: input.turnLeftMs }),
      hint: KEYBOARD_HINT,
      action: { type: 'end-turn', label: 'End turn' },
    };
  }
  if (!input.signedIn) return SIGN_IN_TO_DRIVE;
  if (input.waitingPosition > 0) {
    return {
      text: input.waitingPosition === 1 ? 'You are next in line' : `You are ${place(input.waitingPosition)} in line`,
      detail: `${waitingTime(input)} Keep this page open to keep your place.`,
      action: { type: 'leave', label: 'Leave line' },
    };
  }
  if (input.placeLost) {
    return {
      text: 'You lost your place because the connection was gone for too long.',
      action: { type: 'join', label: 'Get in line' },
    };
  }
  if (input.turnJustEnded) {
    return { text: 'Your turn is over.', action: { type: 'join', label: 'Drive again' } };
  }
  if (input.driverName !== null) {
    return {
      text: `${input.driverName} is driving`,
      ...(input.turnLeftMs === null ? {} : { detail: `${formatCountdown(input.turnLeftMs)} left` }),
      action: { type: 'join', label: 'Get in line' },
    };
  }
  return { text: 'Nobody is driving.', action: { type: 'join', label: 'Drive this robot' } };
}
