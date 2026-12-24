import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { RobotPublic } from '@botparty/shared';

type Props = {
  robot: Pick<RobotPublic, 'name' | 'owner'>;
  isOnline: boolean;
  watching: number;
  recording?: boolean;
};

export function RoomHeader({ robot, isOnline, watching, recording = false }: Props) {
  return (
    <header className="mb-3 flex items-center gap-2">
      <Link
        href="/"
        prefetch={false}
        aria-label="All robots"
        title="All robots"
        className="-ml-2 inline-flex h-11 w-9 flex-shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      >
        <ChevronLeft className="h-5 w-5" />
      </Link>
      <h1 className="min-w-0 truncate text-lg font-bold">{robot.name}</h1>
      <p className="hidden truncate text-sm text-[var(--muted-foreground)] sm:block">
        by {robot.owner.displayName ?? robot.owner.username}
      </p>
      <p className="ml-auto flex flex-shrink-0 items-center gap-2 text-sm text-[var(--muted-foreground)]">
        {recording && (
          <span className="rounded bg-red-700 px-1.5 py-0.5 text-xs font-bold text-white">REC</span>
        )}
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${isOnline ? 'bg-[var(--online)]' : 'bg-[var(--offline)]'}`}
        />
        <span>{isOnline ? 'Live' : 'Offline'}</span>
        {isOnline && watching > 0 && (
          <span>
            <span aria-hidden="true">· </span>
            {watching}
            <span className="max-sm:sr-only"> watching</span>
          </span>
        )}
      </p>
    </header>
  );
}
