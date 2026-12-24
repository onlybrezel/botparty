import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RobotPublic } from '@botparty/shared';

type Props = {
  robot: Pick<RobotPublic, 'name' | 'owner'>;
  isOnline: boolean;
  watching: number;
  recording?: boolean;
  children?: ReactNode;
};

export function RoomHeader({ robot, isOnline, watching, recording = false, children }: Props) {
  return (
    <header className="flex h-14 items-center gap-2 lg:h-[68px]">
      <Link
        href="/"
        prefetch={false}
        aria-label="All robots"
        title="All robots"
        className="-ml-2.5 inline-flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--muted)]"
      >
        <ChevronLeft className="h-5 w-5" />
      </Link>
      <h1 className="min-w-0 truncate text-lg font-bold lg:text-[22px]">{robot.name}</h1>
      <p className="hidden truncate text-[15px] text-[var(--muted-foreground)] sm:block">
        by {robot.owner.displayName ?? robot.owner.username}
      </p>
      <p className="ml-auto flex shrink-0 items-center gap-2 text-[15px] text-[var(--muted-foreground)]">
        {recording && (
          <span className="rounded bg-[var(--live)] px-1.5 py-0.5 text-xs font-bold text-white">REC</span>
        )}
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${isOnline ? 'bg-[var(--online)]' : 'bg-[var(--offline)]'}`}
        />
        <span>
          {isOnline ? 'Live' : 'Offline'}
          {isOnline && watching > 0 ? `, ${watching} watching` : ''}
        </span>
      </p>
      {children}
    </header>
  );
}
