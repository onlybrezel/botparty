import type { TrackReference } from '@livekit/components-react';
import type { RobotStreamCameraConfig } from '@botparty/shared';

export type CameraTrackView = {
  id: string;
  label: string;
  role: string | null;
  order: number;
  trackRef: TrackReference;
  trackName: string;
};

export type StreamConfig = {
  activeCameraId?: string;
  cameras?: RobotStreamCameraConfig[];
} | null | undefined;

function prettifyCameraId(id: string) {
  return id
    .replace(/[._-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (part) => part.toUpperCase()) || 'Camera';
}

function readTrackName(trackRef: TrackReference) {
  const publication = trackRef.publication as { trackName?: string; name?: string } | undefined;
  return publication?.trackName ?? publication?.name ?? '';
}

function readParticipantIdentity(trackRef: TrackReference) {
  const participant = trackRef.participant as { identity?: string; name?: string } | undefined;
  const publication = trackRef.publication as {
    participant?: { identity?: string; name?: string };
  } | undefined;
  return (
    participant?.identity
    ?? publication?.participant?.identity
    ?? participant?.name
    ?? publication?.participant?.name
    ?? ''
  );
}

function parseCameraIdFromTrackName(trackName: string) {
  const trimmed = trackName.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed === 'camera') {
    return 'front';
  }

  const match = /^camera[.:]([a-zA-Z0-9_-]+)$/.exec(trimmed);
  if (match) {
    return match[1];
  }

  return null;
}

function parseCameraIdFromParticipantIdentity(identity: string) {
  const trimmed = identity.trim();
  if (!trimmed) {
    return null;
  }

  const robotMediaMatch = /^robot-media:[^:]+:(.+)$/.exec(trimmed);
  if (robotMediaMatch) {
    return robotMediaMatch[1];
  }

  return null;
}

function parseCameraIdFromParticipantLabel(
  identityOrName: string,
  configuredCameras: RobotStreamCameraConfig[] = [],
) {
  const normalized = identityOrName.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  const match = configuredCameras.find((camera) => {
    const label = camera.label?.trim().toLowerCase();
    const id = camera.id?.trim().toLowerCase();
    return Boolean((label && normalized.endsWith(label)) || (id && normalized.endsWith(id)));
  });

  return match?.id ?? null;
}

export function buildCameraTracks(trackRefs: TrackReference[], streamConfig?: StreamConfig): CameraTrackView[] {
  const configuredCameras = streamConfig?.cameras ?? [];

  return trackRefs
    .map((trackRef, index) => {
      const trackName = readTrackName(trackRef);
      const participantIdentity = readParticipantIdentity(trackRef);
      const parsedCameraId =
        parseCameraIdFromTrackName(trackName)
        ?? parseCameraIdFromParticipantIdentity(participantIdentity)
        ?? parseCameraIdFromParticipantLabel(participantIdentity, configuredCameras);
      const configured =
        (parsedCameraId ? configuredCameras.find((camera) => camera.id === parsedCameraId) : undefined);
      const id = configured?.id ?? parsedCameraId ?? `camera-${index + 1}`;
      const label = configured?.label?.trim() || prettifyCameraId(id);
      const role = configured?.role?.trim() || (index === 0 ? 'primary' : null);
      const order = configuredCameras.findIndex((camera) => camera.id === id);

      return {
        id,
        label,
        role,
        // The robot names its main camera just "camera".
        order: order >= 0 ? order : trackName === 'camera' ? -1 : index,
        trackRef,
        trackName,
      };
    })
    .sort((left, right) => left.order - right.order);
}

export function readMuted(storageKey: string): boolean {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
    return typeof stored === 'object' && stored !== null && 'isMuted' in stored && stored.isMuted === true;
  } catch {
    return false;
  }
}

export function saveMuted(storageKey: string, isMuted: boolean) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ isMuted }));
  } catch {
    // Then the choice only counts for this visit.
  }
}

const SHOW_BOTH_KEY = 'botparty:show-second-camera';
const SHOW_STATS_KEY = 'botparty:show-stream-stats';

function readChoice(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : stored === 'true';
  } catch {
    return fallback;
  }
}

function saveChoice(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Then the choice only counts for this visit.
  }
}

export const readShowBoth = () => readChoice(SHOW_BOTH_KEY, true);
export const saveShowBoth = (value: boolean) => saveChoice(SHOW_BOTH_KEY, value);
export const readShowStats = () => readChoice(SHOW_STATS_KEY, false);
export const saveShowStats = (value: boolean) => saveChoice(SHOW_STATS_KEY, value);
