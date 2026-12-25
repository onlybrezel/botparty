import type { z } from 'zod';
import type {
  loginSchema,
  registerSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  createReportSchema,
  createRobotSchema,
  updateRobotSchema,
  controlCommandSchema,
  chatMessageSchema,
  queueJoinSchema,
  donationRequestSchema,
  checkoutRequestSchema,
  payoutRequestSchema,
  updateNotificationPreferencesSchema,
  analyticsEventSchema,
} from '../schemas/index.js';
import type { Role, RobotVisibility, RobotAccessMode, QueueMode, RobotStatus, ControlButtonAccess, TransactionType } from '../constants/index.js';

export * from './admin.js';

// ─── Auth ────────────────────────────────────────────
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

// ─── Robot ───────────────────────────────────────────
export type CreateRobotInput = z.infer<typeof createRobotSchema>;
export type UpdateRobotInput = z.infer<typeof updateRobotSchema>;

// ─── Control ─────────────────────────────────────────
export type ControlCommand = z.infer<typeof controlCommandSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type QueueJoinInput = z.infer<typeof queueJoinSchema>;

// ─── Wallet & Billing ────────────────────────────────
export type DonationRequest = z.infer<typeof donationRequestSchema>;
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;
export type PayoutRequestInput = z.infer<typeof payoutRequestSchema>;
export type UpdateNotificationPreferencesInput = z.infer<typeof updateNotificationPreferencesSchema>;
export type AnalyticsEventInput = z.infer<typeof analyticsEventSchema>;

export interface WalletTransactionRecord {
  id: string;
  type: TransactionType;
  amount: number;
  balanceAfter: number;
  description: string | null;
  ledgerGroupId: string | null;
  billingIntentId?: string | null;
  payoutRequestId?: string | null;
  controlCommandId?: string | null;
  reconciliationId?: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface WalletSummary {
  balance: number;
  recentTransactions: WalletTransactionRecord[];
}

export interface WsWalletUpdatePayload {
  balance: number;
  delta: number;
  type: TransactionType;
  ledgerGroupId: string | null;
}

export interface WsInsufficientFundsPayload {
  required: number;
  balance: number;
  reason: string;
}

export interface CreditPackage {
  id: string;
  label: string;
  credits: number;
  amountCents: number;
  currency: string;
  bonus?: number;
}

export interface CheckoutResponse {
  provider: 'stripe' | 'paypal';
  intentId: string;
  redirectUrl: string;
  expiresAt: string;
}

export interface PayoutRequestRecord {
  id: string;
  amount: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
  destination: string;
  notes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  paidAt: string | null;
}

export interface CreatorEarningsSummary {
  totalEarnedCredits: number;
  donationsCredits: number;
  buttonPayoutCredits: number;
  pendingPayoutHoldCredits: number;
  availableForPayoutCredits: number;
  byRobot: Array<{
    robotId: string;
    robotName: string;
    earned: number;
    donations: number;
    buttonPayouts: number;
  }>;
}

// ─── User ────────────────────────────────────────────
export interface UserPublic {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: Role;
  createdAt: string;
}

export interface RobotStreamCameraConfig {
  id: string;
  label?: string;
  role?: 'primary' | 'secondary' | 'rear' | 'arm' | 'dock' | string;
  enabled?: boolean;
  publishMode?: 'always_on' | 'preview_only' | 'on_demand' | string;
}

/** The four checks before a robot can be made public. */
export interface RobotGoLive {
  connected: boolean;
  camera: boolean;
  command: boolean;
  emergencyStopTested: boolean;
}

export type RobotGoLiveStep = keyof RobotGoLive;

/** What the owner and staff get instead of the public robot. */
export interface RobotManagedExtras {
  goLive: RobotGoLive;
  takenOffline: boolean;
}

// ─── Reports ─────────────────────────────────────────
export type CreateReportInput = z.infer<typeof createReportSchema>;

export interface ReportRecord {
  id: string;
  status: 'OPEN' | 'RESOLVED';
  reason: string;
  details: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reporter: Pick<UserPublic, 'id' | 'username' | 'displayName'> | null;
  robot: { id: string; name: string; slug: string; takenOffline: boolean } | null;
  user: Pick<UserPublic, 'id' | 'username' | 'displayName'> | null;
}

// ─── Robot Public ────────────────────────────────────
export interface RobotPublic {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  thumbnailUrl: string | null;
  status: RobotStatus;
  visibility: RobotVisibility;
  accessMode: RobotAccessMode;
  queueMode: QueueMode;
  maxTurnTime: number;
  metadata?: {
    access?: {
      video?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      control?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      chat?: 'ALL' | 'AUTHENTICATED' | 'DISABLED';
      /** Seconds a viewer waits between two chat messages */
      chatPauseSec?: number;
    };
    stream?: {
      targetBitrateKbps?: number | null;
      activeCameraId?: string;
      /** ONE: the robot sends only the active camera. */
      sendCameras?: 'ALL' | 'ONE';
      /** By camera id. A camera without an entry uses the settings on the robot. */
      pictures?: Record<string, CameraPicture>;
      /** Cameras and microphone pause while nobody is watching. On unless it is false. */
      efficiencyMode?: boolean;
      cameras?: RobotStreamCameraConfig[];
    };
  } | null;
  tags: string[];
  viewerCount: number;
  /** People waiting for a turn, without the one who drives. Only in lists. */
  waitingCount?: number;
  lastOnlineAt?: string | null;
  owner: Pick<UserPublic, 'id' | 'username' | 'displayName' | 'avatarUrl'>;
  createdAt: string;
}

// ─── Token Payloads ──────────────────────────────────
export interface JwtPayload {
  sub: string;
  username: string;
  role: Role;
  tokenVersion: number;
  iat?: number;
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  tokenVersion: number;
  jti: string;
  /** One per signed-in device. Tokens from before several devices were supported have none. */
  sid?: string;
}

// ─── WebSocket Event Payloads ─────────────────────────
// These are the data shapes sent/received over the WebSocket gateway.
// Both API gateway and frontend consumers should use these types.

export interface WsPresenceUser {
  userId: string;
  username: string;
  displayName: string | null;
}

export interface WsPresenceJoinPayload {
  userId: string;
  username: string;
  displayName: string | null;
}

export interface WsPresenceUpdatePayload {
  viewers: WsPresenceUser[];
}

export interface WsQueueEntry {
  userId: string;
  username: string;
  displayName: string | null;
  position: number;
  joinedAt: string;
  votes?: number;
}

export interface WsQueueUpdatePayload {
  queue: WsQueueEntry[];
}

export interface WsQueueTurnStartPayload {
  userId: string;
  durationSec: number;
  expiresAt: string;
}

export interface WsRobotStatusPayload {
  status: RobotStatus;
}

export interface WsChatMessagePayload {
  id: string;
  userId: string;
  username: string;
  displayName: string | null;
  content: string;
  ts: number;
  isStaff?: boolean;
  isMod?: boolean;
}

export interface WsModActionPayload {
  action: 'TIMEOUT' | 'KICK' | 'BAN' | 'UNBAN' | 'WARN';
  targetUserId: string;
  reason?: string;
  durationSec?: number;
  expiresAt?: string;
  moderatorUsername?: string;
}

export interface WsSessionStartPayload {
  userId: string;
  username: string;
  displayName: string | null;
  expiresAt: string;
}

export interface WsCrowdInputPayload {
  command: string;
  userId: string;
  username: string;
}

export interface WsControlLatencyWarningPayload {
  rttMs: number;
}

export interface WsChatSystemPayload {
  message: string;
  level?: 'info' | 'warning' | 'error';
}

export type NotificationCategory = 'TURN' | 'ROBOT' | 'FINANCE';
export type NotificationKind = 'TURN_SOON' | 'TURN_NOW' | 'ROBOT_OFFLINE' | 'ROBOT_STOPPED' | 'PAYMENT_FINAL' | 'PAYOUT_STATUS' | 'NEW_REPORT' | 'STAFF_MESSAGE' | 'ROBOT_INVITE';

export interface NotificationPreferenceRecord {
  inAppEnabled: boolean;
  browserEnabled: boolean;
  emailTurn: boolean;
  emailRobot: boolean;
  emailFinance: boolean;
  quietStartMin: number | null;
  quietEndMin: number | null;
  timezone: string;
}

export interface NotificationRecord {
  id: string;
  kind: NotificationKind;
  category: NotificationCategory;
  title: string;
  body: string;
  actionUrl: string | null;
  browserRequested: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface AnalyticsDashboard {
  window: { days: number; from: string; to: string };
  definitions: Record<string, string>;
  discovery: number;
  hostActivation: { robotsCreated: number; robotsPublished: number; publishRate: number | null };
  turns: { started: number; completed: number; successRate: number | null; averageDurationMs: number | null };
  monetization: { checkoutIntents: number; paidIntents: number; grossAmountCents: number; conversionRate: number | null };
  webVitals: { sampleCount: number; lcpP75Ms: number | null; inpP75Ms: number | null; clsP75: number | null };
  eventQuality: { schemaVersion: number; retainedDays: number; counts: Array<{ event: string; schemaVersion: number; count: number }> };
}

  // ─── API Response Types ──────────────────────────────
  // Canonical response shapes shared between API and web.

  export interface PlatformStats {
    totalUsers: number;
    totalRobots: number;
    liveRobots: number;
    totalLiveViewers: number;
    activeQueueEntries: number;
    totalSessions: number;
    timestamp: string;
  }

  export type CameraPicture = 'SMOOTH' | 'BALANCED' | 'SHARP' | 'DATA_SAVER';

  export interface RobotCameraReport {
    id: string;
    label: string;
    state: 'off' | 'starting' | 'live' | 'error';
    width?: number | undefined;
    height?: number | undefined;
    targetFps?: number | undefined;
    /** Pictures per second that were really sent. Missing until it was measured. */
    fps?: number | undefined;
    damagedPercent?: number | undefined;
    /** Why there is no picture. */
    error?: string | undefined;
    /** Off because nobody is watching. */
    paused?: boolean | undefined;
  }

  export interface RobotTelemetryPoint {
    ts: number;
    clientVersion: string | null;
    botpartyStreamerVersion?: string | null;
    gitBranch: string | null;
    gitCommit: string | null;
    gitDirty: boolean;
    pythonVersion: string | null;
    cpuPercent: number | null;
    memoryPercent: number | null;
    temperatureC: number | null;
    uptimeSec: number | null;
    controlConnected: boolean;
    livekitConnected: boolean;
    commandsReceived: number;
    cameraFrames: number;
    /** Missing with robot clients before 0.4. */
    cameras?: RobotCameraReport[];
    emergencyStopped: boolean;
    /** Why the motors do not work, in the words of the robot client. */
    motorProblem?: string | null;
  }

  export interface RobotCameraIngress {
    type: 'WHIP';
    ingressId: string;
    url: string;
    streamKey: string;
    endpointUrl: string;
    participantIdentity?: string;
    participantName?: string;
    enableTranscoding: boolean;
    cameraId: string | null;
    isLive: boolean;
  }

  export interface RoomAccessGrant {
    token: string;
    expiresAt: string;
  }

  export interface ActiveSessionRecord {
    id: string;
    startedAt: string;
    endedAt?: string | null;
    user: Pick<UserPublic, 'id' | 'username' | 'displayName'>;
  }

  export interface AllowedUserRecord {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    addedAt: string;
  }

  export interface ControlButtonRecord {
    id: string;
    label: string;
    command: string;
    hotKey: string | null;
    icon: string | null;
    cooldownMs: number;
    costCredits: number;
    access: ControlButtonAccess;
    position: number;
    color: string | null;
    isEnabled?: boolean;
  }

  export interface AdminRecordingFile {
    fileName: string;
    sizeBytes: number;
    modifiedAt: string;
    robotId: string | null;
    cameraId?: string | null;
    recordedAt?: string | null;
    playbackPath?: string;
    playbackExpiresAt?: string;
  }

  export interface AdminRobotRecordingStatus {
    roomName: string;
    active: boolean;
    activeCount: number;
    egressId: string | null;
    startedAt: string | null;
    sessions: Array<{
      egressId: string;
      cameraId: string | null;
      videoTrackId: string | null;
      audioTrackId: string | null;
      startedAt: string | null;
    }>;
    updatedAt: string;
  }
