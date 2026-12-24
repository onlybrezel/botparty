'use client';

import Link from 'next/link';
import { Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import type { OwnerRobot } from '@/lib/api/owner';
import { ENTRY_LABELS, entryChoice, isLive, roomHref, statusLabel } from './robot-form';

export function RobotStatusBadge({ robot }: { robot: Pick<OwnerRobot, 'status' | 'takenOffline'> }) {
  const tone = robot.takenOffline ? 'warning' : isLive(robot) ? 'success' : 'default';
  return <Badge tone={tone}>{statusLabel(robot)}</Badge>;
}

export function sortLiveFirst<T extends Pick<OwnerRobot, 'status' | 'name'>>(robots: readonly T[]) {
  return [...robots].sort(
    (left, right) =>
      Number(isLive(right)) - Number(isLive(left)) || left.name.localeCompare(right.name),
  );
}

export function RobotList({ robots }: { robots: OwnerRobot[] }) {
  return (
    <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--card)]">
      {sortLiveFirst(robots).map((robot) => (
        <li key={robot.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
          <div className="min-w-0 flex-1 basis-48">
            <Link
              href={`/dashboard?robot=${robot.id}`}
              className="block truncate font-semibold hover:underline"
            >
              {robot.name}
            </Link>
            <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
              {ENTRY_LABELS[entryChoice(robot)]}
            </p>
          </div>
          <RobotStatusBadge robot={robot} />
          <span
            className="flex items-center gap-1.5 text-sm text-[var(--muted-foreground)]"
            title="Viewers"
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            {robot.viewerCount}
            <span className="sr-only">viewers</span>
          </span>
          <Link
            href={roomHref(robot)}
            aria-label={`Open room of ${robot.name}`}
            className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'touch-target' })}
          >
            Open room
          </Link>
        </li>
      ))}
    </ul>
  );
}
