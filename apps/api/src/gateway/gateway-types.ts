import type WebSocket from 'ws';

export interface WsClient extends Pick<WebSocket, 'close' | 'ping' | 'readyState' | 'send'> {
  on?: WebSocket['on'];
  terminate?: WebSocket['terminate'];
  id: string;
  /** False while a ping is unanswered */
  isAlive?: boolean | undefined;
  userId?: string | undefined;
  username?: string | undefined;
  authAccessToken?: string | undefined;
  isGuest?: boolean | undefined;
  /** Which robot room this client is subscribed to */
  watchingRobotId?: string | undefined;
  roomAccessToken?: string | undefined;
  joinedAt?: number | undefined;
  /** True if this socket is the robot hardware client */
  isRobot?: boolean | undefined;
  robotId?: string | undefined;
  /** Numbers of the last command and the last stop received from this client */
  commandSequence?: number | undefined;
  stopSequence?: number | undefined;
  /** Timestamp of last chat message (for rate limiting) */
  lastChatAt?: number | undefined;
  /** User role (for rate-limit tier) */
  role?: string | undefined;
  remoteIp?: string | undefined;
  cookieHeader?: string | undefined;
  /** Per-client generic event rate limiting */
  wsEventCount?: number | undefined;
  wsEventWindowStart?: number | undefined;
  wsEventTypeCounts?: Record<string, number> | undefined;
}

/** Lightweight presence record broadcast to the room */
export interface PresenceRecord {
  userId: string;
  username: string;
  joinedAt: number;
}

export interface ActiveTurn {
  sessionId: string;
  userId: string;
  username: string;
  startedAt: number;
  expiresAt: number;
  commands: number;
  peakViewers: number;
}

export type TurnEndReason = 'handoff' | 'timeout' | 'clear' | 'emergency-stop';

export interface EmergencyStop {
  by: string;
  at: number;
}

export interface CommandMetadata {
  user: {
    id: string | null;
    username: string | null;
    role: string | null;
    isGuest: boolean;
    isRobotOwner: boolean;
    isSiteAdmin: boolean;
    isSiteModerator: boolean;
  };
  robotId: string;
  source: 'gateway' | 'system';
}
