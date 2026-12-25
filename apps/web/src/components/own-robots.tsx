'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { isLive, roomHref } from '@/components/dashboard/robot-form';
import { RobotPicture } from '@/components/robot-picture';
import { api, type RobotManaged } from '@/lib/api';
import { useAuth } from '@/lib/store';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

function matches(robot: RobotManaged, q: string, tag: string) {
  if (tag && !robot.tags.includes(tag)) return false;
  const text = [robot.name, robot.description, ...robot.tags].join('\n').toLowerCase();
  return text.includes(q.toLowerCase());
}

function List({ shown, q, tag }: { shown: readonly string[]; q: string; tag: string }) {
  const [robots, setRobots] = useState<RobotManaged[]>([]);
  // Without an answer the page stays as it is for everybody else.
  const load = useCallback(() => api.robots.getMyRobots().then(setRobots, () => undefined), []);
  useVisibilityPolling(load, { intervalMs: 30_000, hiddenIntervalMs: null });

  const own = robots.filter(
    (robot) => robot.visibility !== 'PUBLIC' && !shown.includes(robot.id) && matches(robot, q, tag),
  );
  if (own.length === 0) return null;
  return (
    <section className="mt-9 animate-fade-in">
      <h2 className="text-[17px] font-bold">Your private robots</h2>
      <ul className="mt-2.5 divide-y divide-[var(--border)] border-t border-[var(--border)]">
        {own.map((robot) => (
          <li key={robot.id}>
            <Link
              href={roomHref(robot)}
              prefetch={false}
              className="group flex items-center gap-3.5 py-2.5 text-[15px]"
            >
              <span className="h-[42px] w-[72px] shrink-0 overflow-hidden rounded-md">
                <RobotPicture src={robot.thumbnailUrl} name={robot.name} />
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold group-hover:underline">{robot.name}</span>
              <span className="shrink-0 text-[var(--muted-foreground)]">
                {robot.visibility === 'PRIVATE' ? 'Private' : 'Only with the link'},{' '}
                {isLive(robot) ? <span className="font-semibold text-[var(--online)]">live</span> : 'offline'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Robots of the signed-in person that nobody else sees on the start page. */
export function OwnRobots(props: { shown: readonly string[]; q: string; tag: string }) {
  const { accessToken, userId } = useAuth();
  return accessToken ? <List key={userId} {...props} /> : null;
}
