'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RobotPublic } from '@botparty/shared';
import { api, ApiError } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { canonicalRobotPath } from '@/lib/robot-route';
import { useAuth } from '@/lib/store';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { OnlineRobotViewLoader } from './online-robot-view-loader';
import { RobotRoomSkeleton } from './robot-room-skeleton';
import { RoomMessage } from './room-message';

const OfflineRobotView = dynamic(
  () => import('./offline-robot-view').then((module) => module.OfflineRobotView),
  { loading: () => <RobotRoomSkeleton /> },
);

type Props = {
  slug: string;
  username?: string | null;
};

/** For robots the public lookup does not show: private ones, and names that do not exist. */
export function PrivateRobotLoader({ slug, username = null }: Props) {
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [robot, setRobot] = useState<RobotPublic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isLive = robot?.status === 'ONLINE' || robot?.status === 'BUSY';

  useEffect(() => {
    if (!hasHydrated || !accessToken) return;

    let active = true;
    api.setToken(accessToken);
    const request = username
      ? api.robots.getPrivateRobot(username, slug)
      : api.robots.getPrivateRobotBySlug(slug);
    request
      .then((result) => {
        if (!active) return;
        setRobot(result);
        setError(null);
        if (username !== result.owner.username || slug !== result.slug) {
          router.replace(canonicalRobotPath(result));
        }
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const notFound =
          caught instanceof ApiError && caught.status >= 400 && caught.status < 500 && caught.status !== 429;
        setError(notFound ? 'Robot not found or private.' : 'The robot could not be loaded. Reload the page.');
      });
    return () => {
      active = false;
    };
  }, [accessToken, hasHydrated, router, slug, username]);

  // The page itself cannot see a private robot come online.
  useVisibilityPolling(
    async () => {
      if (robot) setRobot(await api.robots.getPrivateRobot(robot.owner.username, robot.slug));
    },
    { enabled: robot !== null && !isLive, intervalMs: 15_000, runImmediately: false },
  );

  if (hasHydrated && !accessToken) {
    const path = [username, slug].filter(Boolean).map((part) => encodeURIComponent(part ?? '')).join('/');
    return <RoomMessage text="Robot not found or private." signInHref={loginPath(`/robot/${path}`)} />;
  }
  if (robot) {
    return isLive ? (
      <OnlineRobotViewLoader robot={robot} />
    ) : (
      <OfflineRobotView robot={robot} />
    );
  }
  return error ? <RoomMessage text={error} /> : <RobotRoomSkeleton />;
}
