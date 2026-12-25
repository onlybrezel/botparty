import { z } from 'zod';
import './zod.js';
import { LEGAL_POLICY_VERSIONS, LIMITS } from '../constants/index.js';
import { isValidTimezone } from '../validation.js';

export { isValidTimezone } from '../validation.js';

const robotStreamCameraSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(64).optional(),
  role: z.string().min(1).max(32).optional(),
  enabled: z.boolean().optional(),
  publishMode: z.enum(['always_on', 'preview_only', 'on_demand']).optional(),
});

export const cameraPicturesSchema = z
  .record(z.string().min(1).max(64), z.enum(['SMOOTH', 'BALANCED', 'SHARP', 'DATA_SAVER']))
  .refine((pictures) => Object.keys(pictures).length <= 8, 'At most 8 cameras.');

const robotSlugSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/,
    'Use 3 to 50 lowercase letters, numbers and hyphens.',
  );

// ─── Auth Schemas ────────────────────────────────────
export * from './auth.js';

// ─── Robot Schemas ───────────────────────────────────
const accessLevelSchema = z.enum(['ALL', 'AUTHENTICATED', 'DISABLED']);
export const chatPauseSchema = z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(30), z.literal(60)]);

// No defaults here: an update changes only the fields that were sent.
const robotFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(LIMITS.MAX_ROBOT_NAME_LENGTH),
  slug: robotSlugSchema.optional(),
  description: z.string().max(LIMITS.MAX_ROBOT_DESCRIPTION_LENGTH).optional(),
  thumbnailUrl: z.string().url().max(512).optional(),
  visibility: z.enum(['PUBLIC', 'UNLISTED', 'PRIVATE']).optional(),
  accessMode: z.enum(['OPEN', 'PASSWORD', 'LINK_ONLY', 'ALLOWED_USERS']).optional(),
  accessPassword: z
    .string()
    .min(4, 'The password needs at least 4 characters.')
    .max(64)
    .optional(),
  queueMode: z.enum(['FIRST_COME', 'VOTING', 'DISABLED']).optional(),
  maxTurnTime: z
    .number()
    .int()
    .min(LIMITS.MIN_TURN_TIME_MS, 'A turn must last at least 10 seconds.')
    .max(LIMITS.MAX_TURN_TIME_MS, 'A turn can last at most 5 minutes.')
    .optional(),
  tags: z.array(z.string().max(LIMITS.MAX_TAG_LENGTH)).max(LIMITS.MAX_TAGS).optional(),
  acl: z
    .object({
      video: accessLevelSchema.optional(),
      control: accessLevelSchema.optional(),
      chat: accessLevelSchema.optional(),
      chatPauseSec: chatPauseSchema.optional(),
    })
    .optional(),
  stream: z
    .object({
      targetBitrateKbps: z.number().int().min(150).max(3000).nullable().optional(),
      activeCameraId: z.string().min(1).max(64).nullable().optional(),
      sendCameras: z.enum(['ALL', 'ONE']).optional(),
      pictures: cameraPicturesSchema.optional(),
      efficiencyMode: z.boolean().optional(),
      cameras: z.array(robotStreamCameraSchema).max(8).optional(),
    })
    .optional(),
});

// New robots are always private, whatever the request says.
export const createRobotSchema = robotFieldsSchema.omit({ visibility: true });

export const updateRobotSchema = robotFieldsSchema.partial();

// ─── Report Schemas ──────────────────────────────────
export const createReportSchema = z
  .object({
    robotId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
    reason: z.string().trim().min(1, 'Choose a reason.').max(64),
    details: z.string().trim().max(1000).optional(),
  })
  .refine((value) => value.robotId !== undefined || value.userId !== undefined, {
    path: ['robotId'],
    message: 'Choose what you want to report.',
  });

export const reportStatusSchema = z.enum(['OPEN', 'RESOLVED']);

export const updateReportSchema = z.object({ status: reportStatusSchema });

// ─── Control Schemas ─────────────────────────────────
export const controlCommandSchema = z.object({
  commandId: z.string().uuid(),
  buttonId: z.string().uuid().nullish(),
  command: z.string().min(1).max(64),
  value: z
    .union([z.number(), z.string(), z.boolean(), z.object({ x: z.number().finite(), y: z.number().finite() })])
    .nullish(),
});

// ─── Chat Schemas ────────────────────────────────────
export const chatMessageSchema = z.object({
  content: z.string().min(1).max(LIMITS.MAX_CHAT_MESSAGE_LENGTH),
  robotId: z.string().uuid(),
  clientMessageId: z.string().uuid(),
});

// ─── Queue Schemas ───────────────────────────────────
export const queueJoinSchema = z.object({
  robotId: z.string().uuid(),
  priority: z.boolean().default(false),
});

// ─── Wallet & Billing Schemas ────────────────────────
export const donationRequestSchema = z.object({
  robotId: z.string().uuid(),
  amount: z
    .number()
    .int()
    .min(LIMITS.MIN_DONATION_CREDITS)
    .max(LIMITS.MAX_DONATION_CREDITS),
  message: z.string().trim().max(280).optional(),
});

export const checkoutRequestSchema = z.object({
  provider: z.enum(['stripe', 'paypal']),
  packageId: z.string().min(1).max(64),
  successUrl: z.string().url().max(512).optional(),
  cancelUrl: z.string().url().max(512).optional(),
  termsVersion: z.literal(LEGAL_POLICY_VERSIONS.TERMS),
  immediateDeliveryConsent: z.literal(true),
});

export const payoutRequestSchema = z.object({
  amount: z
    .number()
    .int()
    .min(LIMITS.MIN_PAYOUT_REQUEST_CREDITS)
    .max(LIMITS.MAX_PAYOUT_REQUEST_CREDITS),
  destination: z.string().trim().min(3).max(128),
  destinationType: z.enum(['PAYPAL_EMAIL', 'IBAN']),
  notes: z.string().trim().max(1000).optional(),
}).superRefine((value, context) => {
  const destination = value.destination.replace(/\s+/g, '');
  if (value.destinationType === 'PAYPAL_EMAIL' && !/^\S+@\S+\.\S+$/.test(destination)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['destination'], message: 'Invalid PayPal email address' });
  }
  if (value.destinationType === 'IBAN' && !/^[A-Z]{2}[A-Z0-9]{13,32}$/i.test(destination)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['destination'], message: 'Invalid IBAN' });
  }
});

// ─── Notification and analytics schemas ─────────────
export const updateNotificationPreferencesSchema = z.object({
  inAppEnabled: z.boolean().optional(),
  browserEnabled: z.boolean().optional(),
  emailTurn: z.boolean().optional(),
  emailRobot: z.boolean().optional(),
  emailFinance: z.boolean().optional(),
  quietStartMin: z.number().int().min(0).max(1439).nullable().optional(),
  quietEndMin: z.number().int().min(0).max(1439).nullable().optional(),
  timezone: z.string().min(1).max(64).refine(isValidTimezone, 'Timezone must be a valid IANA timezone').optional(),
}).strict().superRefine((value, context) => {
  const hasStart = value.quietStartMin !== undefined && value.quietStartMin !== null;
  const hasEnd = value.quietEndMin !== undefined && value.quietEndMin !== null;
  if (hasStart !== hasEnd) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Quiet hours require both a start and end time' });
  }
  if (hasStart && value.quietStartMin === value.quietEndMin) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Quiet hours must have different start and end times' });
  }
});

export const analyticsEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.enum(['DISCOVERY_ROBOT_VIEW', 'HOST_ONBOARDING_VIEW', 'WALLET_VIEW']),
    robotId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    event: z.literal('PERFORMANCE_WEB_VITAL'),
    payload: z.object({
      metric: z.enum(['CLS', 'FCP', 'FID', 'INP', 'LCP', 'TTFB']),
      value: z.number().finite().min(0).max(10_000_000),
      rating: z.enum(['good', 'needs-improvement', 'poor']),
      path: z.string().startsWith('/').max(200),
      navigationType: z.string().max(40).optional(),
    }).strict(),
  }).strict(),
]);

export const analyticsConsentSchema = z.object({ enabled: z.boolean() }).strict();
