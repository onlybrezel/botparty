'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { WS_PROTOCOL_VERSION } from '@botparty/shared/constants';
import type { RobotPublic } from '@botparty/shared/types';
import { useViewerToken } from '@/components/livekit/use-viewer-token';
import { api } from '@/lib/api';
import { canAskForNotifications, showBrowserNotification } from '@/lib/browser-notification';
import { usePreferences } from '@/lib/preferences';
import { releaseFeatures } from '@/lib/release-features';
import { useAuth } from '@/lib/store';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { useWakeLock } from '@/lib/use-wake-lock';
import {
  buildWidgetControlGroups,
  getErrorMessage,
  getQueuePosition,
  isExpiredToken,
  isRobotOnline,
  type ToastThrottleState,
} from './robot-view-state.helpers';
import { createRobotWsEventHandler } from './robot-view-ws-events';
import { getRoomStatus } from './room-status';
import {
  type ActiveSessionState,
  type ControlButton,
  type EmergencyStop,
  type QueueEntry,
  type QueueEntryWire,
  type Restriction,
  type Viewer,
  getOrCreateGuestSessionId,
  normalizeQueueEntries,
  resolveWsUrl,
} from './types';
import { useControlKeyboard, useGamepadControl, useHeldControls } from './use-control-inputs';
import { useRoomAccess } from './use-room-access';
import { useRoomChat } from './use-room-chat';

/** How often a banned visitor tries to enter again. */
const BAN_RETRY_MS = 60_000;
const TURN_OVER_SHOWN_MS = 60_000;
const FIRST_RECONNECT_MS = 1000;
/** The new queue arrives within this time after a reconnect. */
const RECONNECT_SETTLE_MS = 10_000;
const DEFAULT_COOLDOWN_MS = 150;
/** The server measures the cooldown too, so a waiting value is sent a little later. */
const COOLDOWN_MARGIN_MS = 30;

type AccessMode = 'ALL' | 'AUTHENTICATED' | 'DISABLED';

/** Rerenders every second and returns the time until `at`, or null. */
function useCountdown(at: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [at]);
  return at === null ? null : Math.max(0, at - now);
}

function showNotification(title: string, body: string, tag: string) {
  if (document.hidden) showBrowserNotification(title, body, tag);
}

export function useRobotViewState(robot: RobotPublic) {
  const searchParams = useSearchParams();
  const { accessToken, userId, username, displayName, role, hasHydrated } = useAuth();
  const queuePositionNotifications = usePreferences((state) => state.queuePositionNotifications);
  const queueTurnNotifications = usePreferences((state) => state.queueTurnNotifications);

  // First effect, so every request below is sent with the current sign-in.
  useEffect(() => {
    api.setToken(accessToken);
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  const signedIn = Boolean(accessToken && userId);
  const isStaff = signedIn && (role === 'ADMIN' || role === 'MOD');
  const isOwner = signedIn && userId === robot.owner.id;
  const canModerate = isOwner || isStaff;
  const [guestSessionId] = useState(getOrCreateGuestSessionId);
  const viewerId = signedIn && userId ? userId : `guest:${guestSessionId}`;
  const policy = robot.metadata?.access as
    | { video?: AccessMode; control?: AccessMode; chat?: AccessMode }
    | undefined;
  const allows = (mode: AccessMode = 'AUTHENTICATED') =>
    isOwner || mode === 'ALL' || (mode === 'AUTHENTICATED' && signedIn);

  useEffect(() => {
    if (!hasHydrated || !signedIn) return;
    api.analytics
      .event('DISCOVERY_ROBOT_VIEW', robot.id)
      .catch((error: unknown) => console.error('Failed to report robot view', error));
  }, [hasHydrated, robot.id, signedIn]);

  const [robotStatus, setRobotStatus] = useState(robot.status);
  useEffect(() => setRobotStatus(robot.status), [robot.status]);
  const [controlButtons, setControlButtons] = useState<ControlButton[]>([]);
  const [controlsLoaded, setControlsLoaded] = useState(false);
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [turn, setTurn] = useState<ActiveSessionState | null>(null);
  const [turnEndedAt, setTurnEndedAt] = useState<number | null>(null);
  const [placeLost, setPlaceLost] = useState(false);
  const [notificationsAsked, setNotificationsAsked] = useState(false);
  const [emergencyStop, setEmergencyStop] = useState<EmergencyStop | null>(null);
  const [recording, setRecording] = useState(false);
  const [restriction, setRestriction] = useState<Restriction | null>(null);
  const [connection, setConnection] = useState<'connecting' | 'open' | 'lost'>('connecting');
  const [reconnectAt, setReconnectAt] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [votingForUserId, setVotingForUserId] = useState<string | null>(null);
  const [moderatingUserId, setModeratingUserId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const accessTokenRef = useRef(accessToken);
  const reconnectDelayRef = useRef(FIRST_RECONNECT_MS);
  const wsEventHandlerRef = useRef<(event: string, data: Record<string, unknown>) => void>(() => undefined);
  const reconnectRetryAfterRef = useRef<number | null>(null);
  const reconnectedAtRef = useRef(0);
  const lastErrorToastRef = useRef<ToastThrottleState | null>(null);
  const cooldownMap = useRef(new Map<string, number>());
  const waitingValues = useRef(new Map<string, number>());

  const isOnline = isRobotOnline(robotStatus);
  const banned = restriction?.action === 'BAN';

  // ─── Access and video ─────────────────────────────────────────────────────

  const room = useRoomAccess({
    robot,
    inviteCode: searchParams.get('invite')?.trim() ?? searchParams.get('code')?.trim() ?? '',
    signedIn,
    ready: hasHydrated,
    isStaff: canModerate,
  });
  const inRoom = hasHydrated && room.access === 'open';
  const videoAllowed = allows(policy?.video);
  const video = useViewerToken({
    robotId: robot.id,
    enabled: isOnline && hasHydrated && !banned && videoAllowed && inRoom,
    userId: signedIn ? userId : null,
    roomAccessToken: room.token,
  });

  // ─── Controls ─────────────────────────────────────────────────────────────

  const loadControls = useCallback(async () => {
    try {
      const next = await api.controls.getControls(robot.id);
      setControlButtons((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
      setControlsLoaded(true);
    } catch {
      // The buttons we already have stay in use.
    }
  }, [robot.id]);

  useVisibilityPolling(loadControls, {
    enabled: inRoom,
    intervalMs: 30_000,
    hiddenIntervalMs: null,
    runImmediately: false,
  });
  useEffect(() => {
    if (inRoom) void loadControls();
  }, [inRoom, loadControls, signedIn, room.token]);

  // ─── Queue ────────────────────────────────────────────────────────────────

  const loadQueue = useCallback(async () => {
    setQueue(normalizeQueueEntries((await api.queue.getQueue(robot.id)) as QueueEntryWire[]));
  }, [robot.id]);

  useEffect(() => {
    if (!inRoom || !isOnline) return;
    loadQueue().catch(() => {
      // The room sends the queue again with every change.
    });
  }, [inRoom, isOnline, loadQueue]);

  const queueEnabled = robot.queueMode !== 'DISABLED';
  const drivingAllowed = allows(policy?.control);
  const waiting = queue.filter((entry) => entry.userId !== turn?.userId);
  const waitingPosition = getQueuePosition(waiting, viewerId);
  const connected = connection === 'open';
  const ready = isOnline && inRoom && connected && restriction === null;
  const isDriver =
    ready && emergencyStop === null && drivingAllowed && (!queueEnabled || turn?.userId === viewerId);
  const canStop = ready && emergencyStop === null && (isDriver || canModerate);

  // ─── WebSocket ────────────────────────────────────────────────────────────

  const chat = useRoomChat({
    robotId: robot.id,
    viewerId,
    viewerName: signedIn ? (displayName ?? username ?? 'You') : 'Guest',
    roomAccessToken: room.token,
    wsRef,
  });
  const { setMessages, setHistoryCursor, setHistoryHasMore, removeFrom } = chat;
  const { forget: forgetAccess, token: roomAccessToken } = room;

  wsEventHandlerRef.current = useMemo(
    () =>
      createRobotWsEventHandler({
        currentViewerId: viewerId,
        wsRef,
        reconnectRetryAfterRef,
        lastErrorToastRef,
        onOwnTurnEnded: () => setTurnEndedAt(Date.now()),
        onAccessLost: forgetAccess,
        onJoined: () => {
          reconnectDelayRef.current = FIRST_RECONNECT_MS;
        },
        onChatRemoved: removeFrom,
        setViewers,
        setMessages,
        setChatHistoryCursor: setHistoryCursor,
        setChatHistoryHasMore: setHistoryHasMore,
        setQueue,
        setActiveSession: setTurn,
        setRestriction,
        setRobotStatus,
        setEmergencyStop,
        setRecording,
      }),
    [forgetAccess, removeFrom, setHistoryCursor, setHistoryHasMore, setMessages, viewerId],
  );

  const sendToRoom = useCallback((event: string, data: Record<string, unknown>) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ event, data }));
  }, []);

  const enterRoom = useCallback(() => {
    sendToRoom('room:join', {
      robotId: robot.id,
      protocolVersion: WS_PROTOCOL_VERSION,
      ...(roomAccessToken ? { roomAccessToken } : {}),
      // Then the server does not let us in as a guest when the sign-in has run out.
      ...(signedIn ? { signedIn: true } : {}),
      guestSessionId,
    });
  }, [guestSessionId, robot.id, roomAccessToken, sendToRoom, signedIn]);

  useEffect(() => {
    if (!inRoom) {
      setConnection('connecting');
      return;
    }

    let active = true;
    reconnectDelayRef.current = FIRST_RECONNECT_MS;
    let wasLost = false;
    let timer: number | undefined;

    const connect = async () => {
      // The connection takes over the sign-in when it is opened. Tabs in the background only renew it when the
      // server asks for it, because one tab does that for all of them.
      const token = accessTokenRef.current;
      if (signedIn && token && !document.hidden && isExpiredToken(token)) {
        await api.restoreSession();
        if (!active) return;
      }
      const ws = new WebSocket(resolveWsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        if (!active) return;
        if (wasLost) {
          reconnectedAtRef.current = Date.now();
          // The server only sends the queue again when it changes.
          loadQueue().catch(() => undefined);
        }
        reconnectRetryAfterRef.current = null;
        setReconnectAt(null);
        setConnection('open');
        // A mute is sent again after joining, a lifted one is not mentioned.
        setRestriction((current) => (current?.action === 'TIMEOUT' ? null : current));
        enterRoom();
      };
      ws.onclose = () => {
        if (!active) return;
        wasLost = true;
        setConnection('lost');
        const announcedMs = reconnectRetryAfterRef.current;
        const nextDelayMs = Math.max(reconnectDelayRef.current, announcedMs ?? 0);
        setReconnectAt(announcedMs === null ? null : Date.now() + nextDelayMs);
        reconnectRetryAfterRef.current = null;
        reconnectDelayRef.current = Math.min(reconnectDelayRef.current * 2, 8000);
        timer = window.setTimeout(() => void connect(), nextDelayMs);
      };
      ws.onmessage = (message) => {
        if (!active || typeof message.data !== 'string') return;
        try {
          const payload = JSON.parse(message.data) as { event?: unknown; data?: unknown } | null;
          const data = payload?.data;
          if (typeof payload?.event !== 'string' || typeof data !== 'object' || !data || Array.isArray(data)) {
            return;
          }
          wsEventHandlerRef.current(payload.event, { ...data });
        } catch {
          // Not a message for us.
        }
      };
    };
    void connect();

    const ping = window.setInterval(() => {
      sendToRoom('room:ping', { robotId: robot.id });
    }, 15_000);

    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(ping);
      wsRef.current?.close();
    };
  }, [enterRoom, inRoom, loadQueue, robot.id, sendToRoom, signedIn, viewerId]);

  // Nobody tells a banned visitor that the ban is over.
  useVisibilityPolling(enterRoom, {
    enabled: inRoom && banned,
    intervalMs: BAN_RETRY_MS,
    hiddenIntervalMs: null,
    runImmediately: false,
  });

  // ─── Driving ──────────────────────────────────────────────────────────────

  const sendCommand = useCallback(
    (
      command: string,
      options: { button?: ControlButton | null; value?: unknown; repeat?: boolean } = {},
    ) => {
      const { button, value, repeat } = options;
      const lastAt = cooldownMap.current.get(command) ?? 0;
      const waitMs = lastAt + (button?.cooldownMs ?? DEFAULT_COOLDOWN_MS) - Date.now();
      const send = () => {
        waitingValues.current.delete(command);
        cooldownMap.current.set(command, Date.now());
        sendToRoom('control:command', {
          commandId: crypto.randomUUID(),
          robotId: robot.id,
          command,
          timestamp: Date.now(),
          ...(button ? { buttonId: button.id } : {}),
          ...(value === undefined ? {} : { value }),
        });
      };
      window.clearTimeout(waitingValues.current.get(command));
      if (repeat || waitMs <= 0) send();
      // Where a slider or pad ends up must always reach the robot.
      else if (value !== undefined) {
        waitingValues.current.set(command, window.setTimeout(send, waitMs + COOLDOWN_MARGIN_MS));
      }
    },
    [robot.id, sendToRoom],
  );

  useEffect(() => {
    const waiting = waitingValues.current;
    return () => {
      for (const timer of waiting.values()) window.clearTimeout(timer);
      waiting.clear();
    };
  }, [isDriver, ready]);

  const sendStop = useCallback(() => {
    sendToRoom('control:command', {
      commandId: crypto.randomUUID(),
      robotId: robot.id,
      command: 'stop',
      timestamp: Date.now(),
    });
  }, [robot.id, sendToRoom]);

  const triggerEStop = useCallback(() => {
    sendToRoom('control:emergency-stop', { robotId: robot.id });
  }, [robot.id, sendToRoom]);

  const { heldCommands, press, release, releaseAll } = useHeldControls({
    enabled: isDriver,
    sendCommand,
    sendStop,
  });

  const canUseButton = useCallback(
    (button: ControlButton) => {
      if (!ready || emergencyStop !== null) return false;
      if (button.costCredits > 0 && !releaseFeatures.paidControls) return false;
      if (button.access === 'EVERYONE') return drivingAllowed;
      if (button.access === 'QUEUE_TURN') return isDriver;
      if (button.access === 'MODERATOR') return canModerate;
      return isOwner;
    },
    [canModerate, drivingAllowed, emergencyStop, isDriver, isOwner, ready],
  );
  const usableButtons = useMemo(
    () => controlButtons.filter(canUseButton),
    [canUseButton, controlButtons],
  );
  // The arrows need all buttons: with none at all, the basic four commands are used.
  const driveButtons = isDriver && controlsLoaded ? controlButtons : usableButtons;

  useControlKeyboard({
    enabled: isDriver ? controlsLoaded : usableButtons.length > 0,
    canHold: isDriver,
    canUseEscape: isDriver,
    controlButtons: driveButtons,
    press,
    release,
    sendCommand,
    onEmergencyStop: triggerEStop,
  });
  useGamepadControl({
    enabled: isDriver && controlsLoaded,
    controlButtons: driveButtons,
    press,
    release,
  });

  const widgets = useMemo(() => buildWidgetControlGroups(usableButtons), [usableButtons]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const runAction = useCallback(async (action: () => Promise<unknown>) => {
    setBusyAction(true);
    try {
      await action();
    } catch (error) {
      pushToast(getErrorMessage(error, "That didn't work. Try again."), 'error', 3000);
    } finally {
      setBusyAction(false);
    }
  }, []);

  const joinQueue = useCallback(
    () =>
      runAction(async () => {
        await api.queue.joinQueue(robot.id, roomAccessToken);
        setTurnEndedAt(null);
        setPlaceLost(false);
        await loadQueue();
      }),
    [loadQueue, robot.id, roomAccessToken, runAction],
  );

  const leaveQueue = useCallback(
    () =>
      runAction(async () => {
        releaseAll();
        reconnectedAtRef.current = 0;
        await api.queue.leaveQueue(robot.id);
        await loadQueue();
      }),
    [loadQueue, releaseAll, robot.id, runAction],
  );

  const resetEmergencyStop = useCallback(
    () =>
      runAction(async () => {
        const action = { type: 'reset_safety' } as const;
        await (isOwner
          ? api.robots.enqueueRobotAction(robot.id, action)
          : api.moderation.enqueueStaffRobotAction(robot.id, action));
      }),
    [isOwner, robot.id, runAction],
  );

  const voteFor = useCallback(
    async (targetUserId: string) => {
      setVotingForUserId(targetUserId);
      try {
        await api.queue.voteQueue(robot.id, targetUserId, roomAccessToken);
        await loadQueue();
      } catch (error) {
        pushToast(getErrorMessage(error, 'Your vote was not counted. Try again.'), 'error', 2200);
      } finally {
        setVotingForUserId(null);
      }
    },
    [loadQueue, robot.id, roomAccessToken],
  );

  const moderateUser = useCallback(
    async (targetUserId: string, action: 'TIMEOUT' | 'BAN' | 'UNBAN') => {
      setModeratingUserId(targetUserId);
      try {
        await api.moderation.moderateRobotUser(robot.id, {
          targetUserId,
          action,
          reason: 'Chat moderation',
          ...(action === 'TIMEOUT' ? { durationSec: 300 } : {}),
        });
        const done = { TIMEOUT: 'Muted for 5 minutes.', BAN: 'Banned.', UNBAN: 'Unbanned.' };
        pushToast(done[action], 'success');
        return true;
      } catch (error) {
        pushToast(getErrorMessage(error, "That didn't work. Try again."), 'error');
        return false;
      } finally {
        setModeratingUserId(null);
      }
    },
    [robot.id],
  );

  // After signing in from "Sign in to drive" the visitor should not have to press again.
  const wantsToDrive = searchParams.get('drive') === '1';
  const autoJoinDoneRef = useRef(false);
  useEffect(() => {
    if (!wantsToDrive || autoJoinDoneRef.current || !ready || !signedIn) return;
    autoJoinDoneRef.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete('drive');
    window.history.replaceState(null, '', url);
    if (queueEnabled && drivingAllowed && emergencyStop === null && waitingPosition === 0 && !isDriver) {
      void joinQueue();
    }
  }, [drivingAllowed, emergencyStop, isDriver, joinQueue, queueEnabled, ready, signedIn, waitingPosition, wantsToDrive]);

  // ─── Small reactions ──────────────────────────────────────────────────────

  const wasDriverRef = useRef(false);
  useEffect(() => {
    if (isDriver && !wasDriverRef.current && queueEnabled) {
      setTurnEndedAt(null);
      setPlaceLost(false);
      navigator.vibrate?.(200);
      if (queueTurnNotifications) {
        showNotification(`${robot.name}: your turn`, 'You can drive now.', `botparty-turn-${robot.id}`);
      }
    }
    wasDriverRef.current = isDriver;
  }, [isDriver, queueEnabled, queueTurnNotifications, robot.id, robot.name]);

  const turnUserId = turn?.userId;
  const previousPositionRef = useRef(0);
  useEffect(() => {
    const previous = previousPositionRef.current;
    previousPositionRef.current = waitingPosition;
    if (previous > 0 && waitingPosition === 0 && isOnline && turnUserId !== viewerId) {
      setPlaceLost(Date.now() - reconnectedAtRef.current < RECONNECT_SETTLE_MS);
    }
    if (!queuePositionNotifications || previous === 0 || waitingPosition === 0 || previous === waitingPosition) {
      return;
    }
    showNotification(
      robot.name,
      waitingPosition === 1 ? 'You are next.' : `You are number ${waitingPosition}.`,
      `botparty-queue-${robot.id}`,
    );
  }, [isOnline, queuePositionNotifications, robot.id, robot.name, turnUserId, viewerId, waitingPosition]);

  const ownTurn = isDriver && queueEnabled;
  useWakeLock(ownTurn || waitingPosition > 0);

  const titleStart = ownTurn ? 'Your turn' : waitingPosition === 1 ? 'You are next' : null;
  useEffect(() => {
    if (!titleStart) return;
    const usual = document.title;
    document.title = `${titleStart} - ${robot.name}`;
    return () => {
      document.title = usual;
    };
  }, [robot.name, titleStart]);

  const askForNotifications = useCallback(() => {
    void Notification.requestPermission().finally(() => setNotificationsAsked(true));
  }, []);

  useEffect(() => {
    if (turnEndedAt === null) return;
    const timer = window.setTimeout(() => setTurnEndedAt(null), TURN_OVER_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [turnEndedAt]);

  const restrictionEndsAt = restriction?.expiresAt ?? null;
  useEffect(() => {
    if (restrictionEndsAt === null) return;
    const leftMs = Math.max(0, restrictionEndsAt - Date.now());
    if (leftMs > 24 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(() => (banned ? enterRoom() : setRestriction(null)), leftMs);
    return () => window.clearTimeout(timer);
  }, [banned, enterRoom, restrictionEndsAt]);

  // ─── What to show ─────────────────────────────────────────────────────────

  const turnLeftMs = useCountdown(turn?.expiresAt ?? null);
  const reconnectLeftMs = useCountdown(reconnectAt);
  const status = getRoomStatus({
    robotName: robot.name,
    offline: !isOnline,
    restriction,
    access: hasHydrated ? room.access : 'checking',
    connection,
    reconnectSeconds: reconnectLeftMs ? Math.ceil(reconnectLeftMs / 1000) : null,
    stoppedBy: emergencyStop?.by ?? null,
    stoppedByMe: signedIn && emergencyStop?.by === username,
    canReset: canModerate,
    signedIn,
    queueEnabled,
    drivingAllowed,
    isDriver,
    driverName: turn?.username ?? null,
    turnLeftMs,
    waitingPosition,
    maxTurnTimeMs: robot.maxTurnTime,
    turnJustEnded: turnEndedAt !== null,
    placeLost,
  });

  let videoText: string | null = null;
  if (!isOnline) videoText = `${robot.name} is offline.`;
  else if (banned) videoText = 'You are banned from this room.';
  else if (policy?.video === 'DISABLED' && !isOwner) videoText = 'Video is turned off for this robot.';
  else if (hasHydrated && !videoAllowed) videoText = 'Sign in to watch.';
  else if (room.access !== 'open') videoText = '';
  else if (video.openElsewhere) videoText = 'This robot is open in another tab.';
  else if (video.videoMissing) videoText = 'No video from the robot. Retrying…';

  return {
    robot,
    signedIn,
    isOwner,
    isAdmin: isStaff && role === 'ADMIN',
    accessToken,
    robotStatus,
    isOnline,
    viewerId,
    viewers,
    recording,
    video,
    videoText,
    room,
    status,
    busyAction,
    canAskToNotify: waitingPosition > 0 && !notificationsAsked && canAskForNotifications(),
    askForNotifications,
    joinQueue,
    leaveQueue,
    resetEmergencyStop,
    queueEnabled,
    waiting,
    turn,
    votingForUserId,
    voteFor,
    isDriver,
    canStop,
    triggerEStop,
    controlButtons,
    controlsLoaded,
    heldCommands,
    press,
    release,
    sendCommand,
    widgets,
    canModerate,
    moderatingUserId,
    moderateUser,
    chat,
    canChat: ready && allows(policy?.chat),
    chatNeedsSignIn: hasHydrated && !signedIn && !allows(policy?.chat),
    chatOff: policy?.chat === 'DISABLED' && !isOwner,
  };
}

export type RobotViewState = ReturnType<typeof useRobotViewState>;
