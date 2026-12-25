import type { RobotPublic } from '@botparty/shared';
import { timeAgo } from '@/lib/relative-time';
import { OfflineRobotRefresh } from './offline-robot-refresh';
import { RoomAbout } from './room-about';
import { RoomHeader } from './room-header';
import { RoomStatusLine } from './room-status-line';

export function OfflineRobotView({ robot }: { robot: RobotPublic }) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-10">
      <OfflineRobotRefresh />
      <RoomHeader robot={robot} isOnline={false} watching={0} />
      {robot.thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={robot.thumbnailUrl}
          alt=""
          className="mb-4 aspect-video w-full rounded-[10px] object-cover opacity-60 grayscale"
        />
      )}
      <div>
        <RoomStatusLine
          status={{
            text: `${robot.name} is offline.`,
            detail: `${robot.lastOnlineAt ? `Last online ${timeAgo(robot.lastOnlineAt)}. ` : ''}This page updates when it is back.`,
            action: { type: 'other-robots', label: 'See live robots' },
          }}
        />
      </div>
      <div className="mt-6 border-t border-[var(--border)] pt-5">
        <RoomAbout robot={robot} />
      </div>
    </div>
  );
}
