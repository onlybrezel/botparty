import type { CameraPicture } from '@botparty/shared';
import { LIMITS } from '@botparty/shared/constants';
import type { Audience, GoLiveStepId, OwnerRobot, RobotUpdate } from '@/lib/api/owner';

export type EntryChoice = 'EVERYONE' | 'LINK' | 'PASSWORD' | 'PEOPLE';

export type RobotForm = {
  name: string;
  description: string;
  entry: EntryChoice;
  password: string;
  watch: Audience;
  driving: boolean;
  chat: Audience;
  chatPause: number;
  turnSeconds: string;
  slug: string;
  tags: string;
  queueMode: 'FIRST_COME' | 'VOTING' | 'DISABLED';
  /** The only camera that is sent. Empty for all cameras. */
  onlyCamera: string;
  /** By camera id. A missing one uses the settings on the robot. */
  pictures: Record<string, CameraPicture>;
  /** The video pauses while nobody is watching. */
  efficiencyMode: boolean;
};

export type FormErrors = Partial<Record<keyof RobotForm, string>>;

export const ENTRY_LABELS: Record<EntryChoice, string> = {
  EVERYONE: 'Everyone',
  LINK: 'People with the link',
  PASSWORD: 'Password',
  PEOPLE: 'Only me and people I add',
};

export const GO_LIVE_STEPS: ReadonlyArray<{ id: GoLiveStepId; label: string; missing: string }> = [
  { id: 'connected', label: 'Connected', missing: 'connection' },
  { id: 'camera', label: 'Camera', missing: 'camera' },
  { id: 'command', label: 'Drive it once', missing: 'first drive' },
  { id: 'emergencyStopTested', label: 'Emergency stop tested', missing: 'emergency stop' },
];

export const ADVANCED_FIELDS: ReadonlyArray<keyof RobotForm> = [
  'slug',
  'tags',
  'queueMode',
  'onlyCamera',
  'pictures',
  'efficiencyMode',
];

const MIN_TURN_SECONDS = LIMITS.MIN_TURN_TIME_MS / 1000;
const MAX_TURN_SECONDS = LIMITS.MAX_TURN_TIME_MS / 1000;

const API_FIELDS: Record<string, keyof RobotForm> = {
  name: 'name',
  description: 'description',
  slug: 'slug',
  tags: 'tags',
  visibility: 'entry',
  accessMode: 'entry',
  accessPassword: 'password',
  queueMode: 'queueMode',
  maxTurnTime: 'turnSeconds',
  'acl.video': 'watch',
  'acl.control': 'driving',
  'acl.chat': 'chat',
  'acl.chatPauseSec': 'chatPause',
  stream: 'pictures',
  'stream.sendCameras': 'onlyCamera',
  'stream.activeCameraId': 'onlyCamera',
  'stream.efficiencyMode': 'efficiencyMode',
};

export function formFieldFromApi(field: string | null): keyof RobotForm | null {
  if (!field) return null;
  return API_FIELDS[field] ?? API_FIELDS[field.split('.')[0] ?? ''] ?? null;
}

export function entryChoice(robot: Pick<OwnerRobot, 'visibility' | 'accessMode'>): EntryChoice {
  if (robot.visibility === 'PRIVATE' || robot.accessMode === 'ALLOWED_USERS') return 'PEOPLE';
  if (robot.accessMode === 'PASSWORD') return 'PASSWORD';
  if (robot.accessMode === 'LINK_ONLY' || robot.visibility === 'UNLISTED') return 'LINK';
  return 'EVERYONE';
}

export function entryFields(
  choice: EntryChoice,
  peopleCount: number,
): Required<Pick<RobotUpdate, 'visibility' | 'accessMode'>> {
  switch (choice) {
    case 'EVERYONE':
      return { visibility: 'PUBLIC', accessMode: 'OPEN' };
    case 'LINK':
      return { visibility: 'UNLISTED', accessMode: 'LINK_ONLY' };
    case 'PASSWORD':
      return { visibility: 'PUBLIC', accessMode: 'PASSWORD' };
    case 'PEOPLE':
      return peopleCount > 0
        ? { visibility: 'UNLISTED', accessMode: 'ALLOWED_USERS' }
        : { visibility: 'PRIVATE', accessMode: 'OPEN' };
  }
}

/** Hiding a robot or showing it again. Who may enter stays as it was, and only open robots are listed. */
export function publishFields(
  robot: Pick<OwnerRobot, 'visibility' | 'accessMode'>,
  makePublic: boolean,
): Required<Pick<RobotUpdate, 'visibility' | 'accessMode'>> {
  if (makePublic) {
    const listed = robot.accessMode === 'OPEN' || robot.accessMode === 'PASSWORD';
    return { visibility: listed ? 'PUBLIC' : 'UNLISTED', accessMode: robot.accessMode };
  }
  // Unlisted and open: only the address let people in, so they need the link again later.
  const byAddress = robot.visibility === 'UNLISTED' && robot.accessMode === 'OPEN';
  return { visibility: 'PRIVATE', accessMode: byAddress ? 'LINK_ONLY' : robot.accessMode };
}

export function publishedText(robot: Pick<OwnerRobot, 'name' | 'visibility' | 'accessMode'>) {
  if (robot.visibility === 'PRIVATE') return `${robot.name} is private. Only you can enter.`;
  if (robot.accessMode === 'PASSWORD') return `${robot.name} is public. Visitors need the password.`;
  if (robot.accessMode === 'LINK_ONLY') return `People with the invite link can enter ${robot.name}.`;
  if (robot.accessMode === 'ALLOWED_USERS') return `Only you and the people you added can enter ${robot.name}.`;
  return `${robot.name} is public.`;
}

function videoOf(robot: OwnerRobot): Pick<RobotForm, 'onlyCamera' | 'pictures' | 'efficiencyMode'> {
  const stream = robot.metadata?.stream;
  return {
    onlyCamera: stream?.sendCameras === 'ONE' ? (stream.activeCameraId ?? '') : '',
    pictures: stream?.pictures ?? {},
    efficiencyMode: stream?.efficiencyMode ?? true,
  };
}

function videoUpdate(form: RobotForm, robot: OwnerRobot): NonNullable<RobotUpdate['stream']> {
  const { onlyCamera, pictures, efficiencyMode } = form;
  // The limit from before each camera had its own picture. Nothing shows it any more.
  const oldLimit = robot.metadata?.stream?.targetBitrateKbps ? { targetBitrateKbps: null } : {};
  const video = JSON.stringify({ onlyCamera, pictures, efficiencyMode });
  if (video === JSON.stringify(videoOf(robot))) return oldLimit;
  return {
    ...oldLimit,
    pictures,
    efficiencyMode,
    ...(onlyCamera ? { sendCameras: 'ONE', activeCameraId: onlyCamera } : { sendCameras: 'ALL' }),
  };
}

export function formFromRobot(robot: OwnerRobot): RobotForm {
  const access = robot.metadata?.access;
  return {
    name: robot.name,
    description: robot.description ?? '',
    entry: entryChoice(robot),
    password: '',
    watch: access?.video ?? 'AUTHENTICATED',
    driving: access?.control !== 'DISABLED',
    chat: access?.chat ?? 'AUTHENTICATED',
    chatPause: access?.chatPauseSec ?? 0,
    turnSeconds: String(robot.maxTurnTime / 1000),
    slug: robot.slug,
    tags: robot.tags.join(', '),
    queueMode: robot.queueMode,
    ...videoOf(robot),
  };
}

export function validateForm(form: RobotForm, robot: OwnerRobot): FormErrors {
  const errors: FormErrors = {};
  if (!form.name.trim()) errors.name = 'Enter a name.';
  if (!form.slug.trim()) errors.slug = 'Enter a web address.';

  const turn = Number(form.turnSeconds);
  if (!form.turnSeconds.trim() || !(turn >= MIN_TURN_SECONDS && turn <= MAX_TURN_SECONDS)) {
    errors.turnSeconds = `Enter ${MIN_TURN_SECONDS} to ${MAX_TURN_SECONDS} seconds.`;
  }

  if (form.entry === 'PASSWORD') {
    const password = form.password.trim();
    if (!password && robot.accessMode !== 'PASSWORD') errors.password = 'Enter a password.';
    else if (password && password.length < 4) errors.password = 'Use at least 4 characters.';
  }
  return errors;
}

export function updateFromForm(form: RobotForm, robot: OwnerRobot, peopleCount: number): RobotUpdate {
  const control = robot.metadata?.access?.control;
  const openControl = control === undefined || control === 'DISABLED' ? 'AUTHENTICATED' : control;
  const entry =
    form.entry === entryChoice(robot)
      ? { visibility: robot.visibility, accessMode: robot.accessMode }
      : entryFields(form.entry, peopleCount);

  return {
    name: form.name.trim(),
    slug: form.slug.trim(),
    description: form.description.trim(),
    ...entry,
    ...(form.entry === 'PASSWORD' && form.password.trim()
      ? { accessPassword: form.password.trim() }
      : {}),
    queueMode: form.queueMode,
    maxTurnTime: Math.round(Number(form.turnSeconds) * 1000),
    tags: form.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    acl: {
      video: form.watch,
      control: form.driving ? openControl : 'DISABLED',
      chat: form.chat,
      chatPauseSec: form.chatPause,
    },
    stream: videoUpdate(form, robot),
  };
}

export function missingStepsText(steps: readonly GoLiveStepId[]) {
  const names = GO_LIVE_STEPS.filter((step) => steps.includes(step.id)).map((step) => step.missing);
  return `Not public yet. Still missing: ${names.join(', ')}.`;
}

export function isLive(robot: Pick<OwnerRobot, 'status'>) {
  return robot.status === 'ONLINE' || robot.status === 'BUSY';
}

export function statusLabel(robot: Pick<OwnerRobot, 'status' | 'takenOffline'>) {
  if (robot.takenOffline) return 'Taken offline by staff';
  if (robot.status === 'BUSY') return 'In use';
  if (robot.status === 'MAINTENANCE') return 'Maintenance';
  return robot.status === 'ONLINE' ? 'Online' : 'Offline';
}

/** The invite link of a robot. It is empty until the robot has the right code. */
export function inviteHref(robot: Pick<OwnerRobot, 'owner' | 'slug' | 'accessMode' | 'inviteCode'>) {
  const code = robot.inviteCode;
  if (!code || (robot.accessMode === 'ALLOWED_USERS' && !code.startsWith('join-'))) return null;
  return `/robot/${robot.owner.username}/${robot.slug}?invite=${encodeURIComponent(code)}`;
}

export function roomHref(
  robot: Pick<OwnerRobot, 'owner' | 'slug' | 'accessMode' | 'inviteCode'>,
) {
  return (
    (robot.accessMode === 'LINK_ONLY' ? inviteHref(robot) : null)
    ?? `/robot/${robot.owner.username}/${robot.slug}`
  );
}
