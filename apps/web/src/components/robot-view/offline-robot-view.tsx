import type { RobotPublic } from '@botparty/shared';
import { OfflineRobotRefresh } from './offline-robot-refresh';
import { RoomAbout } from './room-about';
import { RoomHeader } from './room-header';
import { RoomStatusLine } from './room-status-line';

export function OfflineRobotView({ robot }: { robot: RobotPublic }) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-10 pt-3 lg:pt-5">
      <OfflineRobotRefresh />
      <RoomHeader robot={robot} isOnline={false} watching={0} />
      {robot.thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={robot.thumbnailUrl}
          alt=""
          className="mb-3 aspect-video w-full rounded-xl object-cover opacity-60 grayscale"
        />
      )}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
        <RoomStatusLine
          status={{
            text: `${robot.name} is offline.`,
            action: { type: 'other-robots', label: 'See live robots' },
          }}
        />
      </div>
      <div className="mt-6">
        <RoomAbout robot={robot} />
      </div>
    </div>
  );
}
