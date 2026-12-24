import { useCallback, useState } from 'react';
import type { RobotPublic } from '@botparty/shared';
import { api } from '@/lib/api';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { getErrorMessage, isRobotOnline } from './robot-view-state.helpers';

export function useRobotRecordingState({
  robotId,
  robotStatus,
  accessToken,
}: {
  robotId: string;
  robotStatus: RobotPublic['status'];
  accessToken: string | null;
}) {
  /** null until the first answer. */
  const [active, setActive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setActive((await api.moderation.getAdminRobotRecordingStatus(robotId)).active);
      setError(null);
    } catch (caught) {
      setError(getErrorMessage(caught, 'The recording status could not be loaded.'));
    }
  }, [robotId]);

  useVisibilityPolling(refresh, {
    enabled: Boolean(accessToken) && isRobotOnline(robotStatus),
    intervalMs: 15_000,
    hiddenIntervalMs: null,
  });

  const toggle = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = active
        ? await api.moderation.stopAdminRobotRecording(robotId)
        : await api.moderation.startAdminRobotRecording(robotId);
      setActive(next.active);
    } catch (caught) {
      setError(getErrorMessage(caught, "That didn't work. Try again."));
    } finally {
      setBusy(false);
    }
  }, [active, robotId]);

  return { active, busy, error, toggle };
}
