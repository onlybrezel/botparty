import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { RobotPublic } from '@botparty/shared';
import { LIMITS } from '@botparty/shared/constants';
import { api } from '@/lib/api';
import { pushToast } from '@/lib/toast';
import {
  mergeChatMessages,
  plainErrorText,
  pushThrottledToast,
  type ToastThrottleState,
} from './robot-view-state.helpers';
import {
  normalizeQueueEntries,
  type ActiveSessionState,
  type ChatMsg,
  type EmergencyStop,
  type QueueEntry,
  type QueueEntryWire,
  type Restriction,
  type Viewer,
} from './types';

type RobotWsEventHandlerParams = {
  currentViewerId: string;
  wsRef: RefObject<WebSocket | null>;
  reconnectRetryAfterRef: RefObject<number | null>;
  lastErrorToastRef: RefObject<ToastThrottleState | null>;
  onOwnTurnEnded: () => void;
  onAccessLost: () => void;
  onJoined: () => void;
  onChatRemoved: (isRemoved: (message: ChatMsg) => boolean) => void;
  setViewers: Dispatch<SetStateAction<Viewer[]>>;
  setMessages: Dispatch<SetStateAction<ChatMsg[]>>;
  setChatHistoryCursor: Dispatch<SetStateAction<number | null>>;
  setChatHistoryHasMore: Dispatch<SetStateAction<boolean>>;
  setQueue: Dispatch<SetStateAction<QueueEntry[]>>;
  setActiveSession: Dispatch<SetStateAction<ActiveSessionState | null>>;
  setRestriction: Dispatch<SetStateAction<Restriction | null>>;
  setRobotStatus: Dispatch<SetStateAction<RobotPublic['status']>>;
  setEmergencyStop: Dispatch<SetStateAction<EmergencyStop | null>>;
  setRecording: Dispatch<SetStateAction<boolean>>;
};

function getEventTimestamp(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isViewer(value: unknown): value is Viewer {
  return isRecord(value)
    && typeof value['userId'] === 'string'
    && typeof value['username'] === 'string';
}

function isQueueEntryWire(value: unknown): value is QueueEntryWire {
  if (!isRecord(value) || typeof value['userId'] !== 'string' || typeof value['position'] !== 'number') {
    return false;
  }
  return value['username'] === undefined || value['username'] === null || typeof value['username'] === 'string';
}

function isRobotStatus(value: unknown): value is RobotPublic['status'] {
  return value === 'ONLINE' || value === 'OFFLINE' || value === 'BUSY' || value === 'MAINTENANCE';
}

function readTime(value: unknown) {
  const time = typeof value === 'string' ? Date.parse(value) : value;
  return typeof time === 'number' && Number.isFinite(time) ? time : null;
}

function readTurn(data: Record<string, unknown>): ActiveSessionState | null {
  const userId = data['userId'];
  if (typeof userId !== 'string') return null;
  return {
    sessionId: typeof data['sessionId'] === 'string' ? data['sessionId'] : `session-${userId}`,
    userId,
    username: typeof data['username'] === 'string' ? data['username'] : userId.slice(0, 8),
    expiresAt: readTime(data['expiresAt']),
  };
}

function readEmergencyStop(value: unknown): EmergencyStop | null {
  if (!isRecord(value)) return null;
  return {
    by: typeof value['by'] === 'string' && value['by'] ? value['by'] : 'someone',
    at: getEventTimestamp(value['at']),
  };
}

export function createRobotWsEventHandler(params: RobotWsEventHandlerParams) {
  let historyCount = 0;
  const isMe = (data: Record<string, unknown>) => data['userId'] === params.currentViewerId;

  const markNotSent = (clientMessageId: unknown) => {
    if (typeof clientMessageId !== 'string') return;
    params.setMessages((current) =>
      current.map((entry) =>
        entry.clientMessageId === clientMessageId ? { ...entry, delivery: 'failed' } : entry,
      ),
    );
  };

  const handleError = (data: Record<string, unknown>) => {
    const message = typeof data['message'] === 'string' ? data['message'] : '';

    if (message === 'Invalid session token') {
      const socket = params.wsRef.current;
      void api.restoreSession().finally(() => {
        api.syncTokenFromStore();
        socket?.close();
      });
      return;
    }
    if (message === 'Room access verification required') {
      params.onAccessLost();
      return;
    }
    if (data['code'] === 'CHAT_NOT_SENT') markNotSent(data['clientMessageId']);

    const restriction = data['restriction'];
    if (isRecord(restriction) && (restriction['action'] === 'BAN' || restriction['action'] === 'TIMEOUT')) {
      params.setRestriction({
        action: restriction['action'],
        expiresAt: readTime(restriction['expiresAt']),
      });
      return;
    }
    // The room already shows who stopped the robot.
    if (data['code'] === 'EMERGENCY_STOPPED') return;

    const text = message ? plainErrorText(message) : "That didn't work. Try again.";
    pushThrottledToast(params.lastErrorToastRef, text, text, { cooldownMs: 5000, kind: 'error' });
  };

  return (event: string, data: Record<string, unknown>) => {
    switch (event) {
      case 'room:join':
        if (data['ok'] !== true) break;
        historyCount = 0;
        params.onJoined();
        // A mute is sent before this answer, a ban never is.
        params.setRestriction((current) => (current?.action === 'BAN' ? null : current));
        if (isRobotStatus(data['status'])) params.setRobotStatus(data['status']);
        params.setEmergencyStop(readEmergencyStop(data['emergencyStop']));
        params.setRecording(data['recording'] === true);
        params.setActiveSession(isRecord(data['turn']) ? readTurn(data['turn']) : null);
        break;
      case 'robot:emergency-stopped':
        params.setEmergencyStop(readEmergencyStop(data));
        break;
      case 'robot:emergency-reset':
        params.setEmergencyStop(null);
        break;
      case 'robot:recording':
        params.setRecording(data['active'] === true);
        break;
      case 'presence:update':
        params.setViewers(Array.isArray(data['viewers']) ? data['viewers'].filter(isViewer) : []);
        break;
      case 'presence:join': {
        if (!isViewer(data)) break;
        const { userId, username } = data;
        params.setViewers((current) =>
          current.some((entry) => entry.userId === userId) ? current : [...current, { userId, username }],
        );
        break;
      }
      case 'presence:leave':
        params.setViewers((current) => current.filter((entry) => entry.userId !== data['userId']));
        break;
      case 'chat:message': {
        if (!isViewer(data) || typeof data['content'] !== 'string') break;
        const clientMessageId = data['clientMessageId'];
        const nextMessage: ChatMsg = {
          userId: data.userId,
          username: data.username,
          content: data['content'],
          timestamp: getEventTimestamp(data['timestamp']),
          ...(typeof clientMessageId === 'string' ? { clientMessageId, delivery: 'sent' } : {}),
        };
        if (data['historical'] === true) {
          params.setChatHistoryCursor((cursor) =>
            cursor === null ? nextMessage.timestamp : Math.min(cursor, nextMessage.timestamp),
          );
          historyCount += 1;
          if (historyCount >= LIMITS.CHAT_HISTORY_ON_JOIN) params.setChatHistoryHasMore(true);
        }
        params.setMessages((current) => mergeChatMessages(current, [nextMessage]));
        break;
      }
      case 'chat:removed':
        params.onChatRemoved((message) => message.userId === data['userId']);
        break;
      case 'chat:message-removed':
        params.onChatRemoved((message) => {
          if (message.id) return message.id === data['id'];
          if (message.userId !== data['userId']) return false;
          return message.clientMessageId && data['clientMessageId']
            ? message.clientMessageId === data['clientMessageId']
            : message.timestamp === data['timestamp'];
        });
        break;
      case 'chat:system': {
        const content = data['message'];
        if (typeof content !== 'string') break;
        params.setMessages((current) =>
          mergeChatMessages(current, [
            {
              userId: 'system',
              username: 'system',
              content,
              timestamp: getEventTimestamp(data['timestamp']),
              isSystem: true,
            },
          ]),
        );
        break;
      }
      case 'queue:update':
        params.setQueue(
          normalizeQueueEntries(Array.isArray(data['queue']) ? data['queue'].filter(isQueueEntryWire) : undefined),
        );
        break;
      case 'session:start':
      case 'queue:turn-start': {
        const turn = readTurn(data);
        if (turn) params.setActiveSession(turn);
        break;
      }
      case 'session:end':
      case 'queue:turn-end': {
        const userId = data['userId'];
        if (isMe(data)) params.onOwnTurnEnded();
        params.setActiveSession((current) =>
          typeof userId === 'string' && current && current.userId !== userId ? current : null,
        );
        break;
      }
      case 'mod:timeout':
      case 'mod:ban':
        if (!isMe(data)) break;
        params.setRestriction({
          action: event === 'mod:ban' ? 'BAN' : 'TIMEOUT',
          expiresAt: readTime(data['expiresAt']),
        });
        break;
      case 'mod:kick':
        if (isMe(data)) pushToast('A moderator removed you from the queue.', 'error', 2600);
        break;
      case 'mod:unban':
        if (!isMe(data)) break;
        params.setRestriction(null);
        pushToast('You can chat and drive again.', 'success', 2200);
        break;
      case 'robot:status':
        if (!isRobotStatus(data['status'])) break;
        params.setRobotStatus(data['status']);
        if (data['status'] === 'OFFLINE') {
          params.setQueue([]);
          params.setActiveSession(null);
        }
        break;
      case 'server:shutdown': {
        const retryAfterMs = data['retryAfterMs'];
        params.reconnectRetryAfterRef.current =
          typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
            ? Math.max(1000, retryAfterMs)
            : 12_000;
        break;
      }
      case 'wallet:insufficient':
        pushToast(
          typeof data['required'] === 'number'
            ? `Not enough credits. This button costs ${data['required']}.`
            : 'Not enough credits for this button.',
          'error',
          3500,
        );
        break;
      case 'wallet:update':
        if (typeof data['balance'] !== 'number') break;
        window.dispatchEvent(
          new CustomEvent<{ balance: number }>('botparty:wallet-update', {
            detail: { balance: data['balance'] },
          }),
        );
        break;
      case 'error':
        handleError(data);
        break;
    }
  };
}
