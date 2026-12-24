'use client';

import Link from 'next/link';
import type { RobotPublic } from '@botparty/shared';
import { LiveKitPlayer } from '@/components/livekit-player';
import { useViewerToken } from '@/components/livekit/use-viewer-token';
import { OfflineRobotRefresh } from '@/components/robot-view/offline-robot-refresh';
import { canonicalRobotPath } from '@/lib/robot-route';

export function EmbedRobotView({ robot }: { robot: RobotPublic }) {
  const isOnline = robot.status === 'ONLINE' || robot.status === 'BUSY';
  const isOpen = robot.accessMode === 'OPEN';
  const video = useViewerToken({ robotId: robot.id, enabled: isOnline && isOpen });

  let text: string | null = null;
  if (!isOnline) text = `${robot.name} is offline.`;
  else if (!isOpen) text = 'Open this robot on BotParty to watch.';
  else if (video.videoMissing) text = 'No video from the robot. Retrying…';
  else if (!video.credentials) text = 'Loading video…';

  return (
    <div className="flex h-screen flex-col bg-black text-white">
      <OfflineRobotRefresh />
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2">
        <p className="truncate text-sm font-semibold">{robot.name}</p>
        <Link
          href={canonicalRobotPath(robot)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center rounded-lg border border-white/25 px-3 text-xs font-semibold text-white transition hover:border-white/50"
        >
          Open on BotParty
        </Link>
      </div>
      <div className="relative min-h-0 flex-1">
        {isOnline && video.credentials && (
          <LiveKitPlayer
            key={video.credentials.id}
            token={video.credentials.token}
            livekitUrl={video.credentials.url}
            streamConfig={robot.metadata?.stream}
            volumeStorageKey={`botparty:robot:${robot.id}:stream-volume`}
            onPlaying={video.onVideoPlaying}
            onStreamStalled={video.retryVideo}
            onOpenElsewhere={video.retryVideo}
          />
        )}
        {text && (
          <p className="absolute inset-0 z-[5] flex items-center justify-center bg-black px-6 text-center text-sm text-zinc-200">
            {text}
          </p>
        )}
      </div>
    </div>
  );
}
