import type { MutableRefObject } from 'react';
import type { ToastKind } from '@/lib/toast';
import { pushToast } from '@/lib/toast';
import {
  findDriveControl,
  parseWidgetConfig,
  type ChatMsg,
  type ControlButton,
  type QueueEntry,
  type SliderWidgetConfig,
  type XYWidgetConfig,
} from './types';

const MAX_CHAT_BUFFER = 500;
/** Nobody can write faster than this. */
const CONFIRMED_GAP_MS = 200;
const UNCONFIRMED_GAP_MS = 10_000;
const CHAT_STORAGE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CHAT_STORAGE_PREFIX = 'botparty.chat.';
const ROOM_ACCESS_STORAGE_PREFIX = 'botparty.room-access.';

export type ToastThrottleState = {
  key: string;
  timestamp: number;
};

export type WidgetControlGroups = {
  extraButtonControls: ControlButton[];
  sliderControls: Array<{ button: ControlButton; widget: SliderWidgetConfig }>;
  xyControls: Array<{ button: ControlButton; widget: XYWidgetConfig }>;
};

function getChatStorageKey(robotId: string) {
  return `${CHAT_STORAGE_PREFIX}${robotId}`;
}

function getRoomAccessStorageKey(robotId: string) {
  return `${ROOM_ACCESS_STORAGE_PREFIX}${robotId}`;
}

const isUnconfirmed = (message: ChatMsg) => message.delivery === 'sending' || message.delivery === 'failed';

/**
 * Where the same message already is, or -1. Older copies have no ID. They have the time of the server like every
 * confirmed message, only a message without an answer still has the time of this device.
 */
function findSameMessage(messages: ChatMsg[], wanted: ChatMsg): number {
  let found = -1;
  let foundGapMs = Infinity;
  for (const [index, message] of messages.entries()) {
    if (message.clientMessageId && wanted.clientMessageId) {
      if (message.clientMessageId === wanted.clientMessageId) return index;
      continue;
    }
    if (message.userId !== wanted.userId || message.content !== wanted.content) continue;
    const gapMs = Math.abs(message.timestamp - wanted.timestamp);
    const allowedMs = isUnconfirmed(message) || isUnconfirmed(wanted) ? UNCONFIRMED_GAP_MS : CONFIRMED_GAP_MS;
    if (gapMs > allowedMs || gapMs >= foundGapMs) continue;
    found = index;
    foundGapMs = gapMs;
  }
  return found;
}

export function mergeChatMessages(existing: ChatMsg[], incoming: ChatMsg[]): ChatMsg[] {
  const merged = [...existing];

  for (const message of incoming) {
    const index = findSameMessage(merged, message);
    const previous = merged[index];
    if (!previous) {
      merged.push(message);
      continue;
    }
    // A copy without a delivery state comes from the server, so the message did arrive.
    const delivery = message.delivery ?? (previous.delivery ? 'sent' : undefined);
    merged[index] = { ...previous, ...message, ...(delivery ? { delivery } : {}) };
  }

  return merged
    .sort((left, right) => left.timestamp - right.timestamp)
    .slice(-MAX_CHAT_BUFFER);
}

/** Whether a sign-in has run out, by the clock of this device. */
export function isExpiredToken(token: string) {
  try {
    const payload = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(payload)) as { exp?: unknown };
    return typeof exp === 'number' && exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

export function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? plainErrorText(error.message) : fallback;
}

export function isRobotOnline(status: string) {
  return status === 'ONLINE' || status === 'BUSY';
}

export function getQueuePosition(queue: QueueEntry[], currentViewerId: string) {
  return queue.findIndex((entry) => entry.userId === currentViewerId) + 1;
}

export function loadStoredChatMessages(robotId: string): ChatMsg[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(getChatStorageKey(robotId));
    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [];
    }

    const oldest = parsed[0];
    if (
      !oldest ||
      typeof oldest !== 'object' ||
      typeof oldest.timestamp !== 'number' ||
      Date.now() - oldest.timestamp >= CHAT_STORAGE_MAX_AGE_MS
    ) {
      return [];
    }

    const messages = parsed.filter((entry): entry is ChatMsg =>
      typeof entry === 'object'
      && entry !== null
      && typeof entry.userId === 'string'
      && typeof entry.username === 'string'
      && typeof entry.content === 'string'
      && typeof entry.timestamp === 'number',
    );
    return mergeChatMessages(
      [],
      messages.map((message) =>
        message.delivery === 'sending' ? { ...message, delivery: 'failed' } : message,
      ),
    );
  } catch {
    return [];
  }
}

export function saveStoredChatMessages(robotId: string, messages: ChatMsg[]) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(getChatStorageKey(robotId), JSON.stringify(messages));
  } catch {
    // Ignore storage quota errors and privacy-mode storage failures.
  }
}

export function loadStoredRoomAccessToken(robotId: string) {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.sessionStorage.getItem(getRoomAccessStorageKey(robotId));
  } catch {
    return null;
  }
}

export function clearStoredRoomAccessToken(robotId: string) {
  try {
    window.sessionStorage.removeItem(getRoomAccessStorageKey(robotId));
  } catch {
    // Without storage there is nothing to remove.
  }
}

export function saveStoredRoomAccessToken(robotId: string, token: string) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.setItem(getRoomAccessStorageKey(robotId), token);
  } catch {
    // Ignore storage failures and keep the in-memory token.
  }
}

export function buildWidgetControlGroups(controlButtons: ControlButton[]): WidgetControlGroups {
  const extraButtonControls: ControlButton[] = [];
  const sliderControls: Array<{ button: ControlButton; widget: SliderWidgetConfig }> = [];
  const xyControls: Array<{ button: ControlButton; widget: XYWidgetConfig }> = [];

  const driveButtons = (['w', 'a', 's', 'd'] as const).map(
    (direction) => findDriveControl(controlButtons, direction)?.button,
  );

  for (const button of controlButtons) {
    if (driveButtons.includes(button)) {
      continue;
    }

    const widget = parseWidgetConfig(button.icon ?? null);
    if (!widget) {
      extraButtonControls.push(button);
      continue;
    }

    if (widget.kind === 'slider') {
      sliderControls.push({ button, widget });
      continue;
    }

    xyControls.push({ button, widget });
  }

  return {
    extraButtonControls,
    sliderControls,
    xyControls,
  };
}

const PLAIN_ERRORS: Record<string, string> = {
  'Robot realtime control channel is offline': 'The robot is not responding. Try again shortly.',
  'The robot is offline': 'The robot is not responding. Try again shortly.',
  'Unknown, disabled or mismatched control': 'This button is not available.',
  'Unknown or disabled control': 'This button is not available.',
  'This control is reserved for the robot owner': 'Only the owner can use this button.',
  'This control is reserved for moderators': 'Only moderators can use this button.',
  'Please sign in to control this robot': 'Sign in to drive this robot.',
  'Please sign in to chat in this room': 'Sign in to chat.',
  'Wait for your turn in the queue before sending controls': "It's not your turn yet.",
  'CSRF token mismatch': "That didn't work. Reload the page.",
};

/** Messages from the server in words a visitor understands. */
export function plainErrorText(message: string) {
  return PLAIN_ERRORS[message] ?? message;
}

export function pushThrottledToast(
  lastToastRef: MutableRefObject<ToastThrottleState | null>,
  key: string,
  message: string,
  options: {
    cooldownMs: number;
    kind?: ToastKind;
    durationMs?: number;
  },
) {
  const now = Date.now();
  const lastToast = lastToastRef.current;

  if (lastToast && lastToast.key === key && now - lastToast.timestamp < options.cooldownMs) {
    return false;
  }

  pushToast(message, options.kind, options.durationMs);
  lastToastRef.current = {
    key,
    timestamp: now,
  };
  return true;
}
