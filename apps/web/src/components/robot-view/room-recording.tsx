import type { RobotPublic } from '@botparty/shared';
import { Button } from '@/components/ui/button';
import { useRobotRecordingState } from './use-robot-recording-state';

/** For admins only. */
export function RoomRecording(props: {
  robotId: string;
  robotStatus: RobotPublic['status'];
  accessToken: string | null;
}) {
  const { active, busy, error, toggle } = useRobotRecordingState(props);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="secondary"
        className="h-11"
        disabled={busy || active === null}
        onClick={() => void toggle()}
      >
        {active ? 'Stop recording' : 'Start recording'}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
