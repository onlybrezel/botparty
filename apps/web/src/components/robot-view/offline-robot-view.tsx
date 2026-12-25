import { Suspense } from 'react';
import type { RobotPublic } from '@botparty/shared';
import { RobotPicture } from '@/components/robot-picture';
import { timeAgo } from '@/lib/relative-time';
import { OfflineInvite } from './offline-invite';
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
        <RobotPicture
          src={robot.thumbnailUrl}
          name={robot.name}
          className="mb-4 aspect-video w-full rounded-[10px] opacity-60 grayscale"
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
        <Suspense fallback={null}>
          <OfflineInvite robot={robot} />
        </Suspense>
      </div>
      <div className="mt-6 border-t border-[var(--border)] pt-5">
        <RoomAbout robot={robot} />
      </div>
    </div>
  );
}
