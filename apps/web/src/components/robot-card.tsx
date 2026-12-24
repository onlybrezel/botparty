import Link from 'next/link';
import Image from 'next/image';
import type { RobotPublic } from '@botparty/shared';
import { timeAgo } from '@/lib/relative-time';
import { canonicalRobotPath } from '@/lib/robot-route';

function Picture({ robot, sizes }: { robot: RobotPublic; sizes: string }) {
  if (!robot.thumbnailUrl) {
    return (
      <span
        aria-hidden="true"
        className="flex h-full w-full items-center justify-center text-2xl font-semibold text-[var(--muted-foreground)]"
      >
        {robot.name.trim().charAt(0).toUpperCase() || 'R'}
      </span>
    );
  }
  return (
    <Image
      src={robot.thumbnailUrl}
      alt={robot.name}
      fill
      unoptimized={robot.thumbnailUrl.startsWith('/api/') || robot.thumbnailUrl.startsWith('http')}
      className="object-cover"
      sizes={sizes}
    />
  );
}

const ownerName = (robot: RobotPublic) => robot.owner.displayName ?? robot.owner.username;

/** What a visitor can do right now. */
export function availability(robot: RobotPublic): { text: string; free: boolean } {
  if (robot.accessMode === 'PASSWORD') return { text: 'Password', free: false };
  if (robot.accessMode !== 'OPEN') return { text: 'Invite only', free: false };
  if (robot.metadata?.access?.control === 'DISABLED') return { text: 'Watch only', free: false };
  if (robot.waitingCount) return { text: `${robot.waitingCount} waiting`, free: false };
  if (robot.status === 'BUSY') return { text: 'In use', free: false };
  return { text: 'Free now', free: true };
}

export default function RobotCard({ robot }: { robot: RobotPublic }) {
  const { text, free } = availability(robot);
  return (
    <Link href={canonicalRobotPath(robot)} prefetch={false} className="group block rounded-[10px]">
      <div className="relative aspect-video overflow-hidden rounded-[10px] bg-[var(--muted)]">
        <Picture robot={robot} sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" />
        {robot.viewerCount > 0 && (
          <span className="absolute bottom-2 left-2 rounded-md bg-black/75 px-2 py-0.5 text-[13px] font-semibold text-white">
            {robot.viewerCount} watching
          </span>
        )}
      </div>
      <h3 className="mt-2.5 truncate font-semibold group-hover:underline">{robot.name}</h3>
      <p className="flex justify-between gap-3 text-[15px] text-[var(--muted-foreground)]">
        <span className="truncate">by {ownerName(robot)}</span>
        <span className={`shrink-0 ${free ? 'font-semibold text-[var(--online)]' : ''}`}>{text}</span>
      </p>
    </Link>
  );
}

export function OfflineRobotRow({ robot }: { robot: RobotPublic }) {
  return (
    <Link
      href={canonicalRobotPath(robot)}
      prefetch={false}
      className="group flex items-center gap-3.5 py-2.5 text-[15px]"
    >
      <span className="relative h-[42px] w-[72px] shrink-0 overflow-hidden rounded-md bg-[var(--muted)] opacity-75 grayscale">
        <Picture robot={robot} sizes="72px" />
      </span>
      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-1.5">
        <span className="block truncate font-semibold group-hover:underline">{robot.name}</span>
        <span className="block shrink-0 text-[var(--muted-foreground)]">by {ownerName(robot)}</span>
      </span>
      {robot.lastOnlineAt ? (
        <span className="shrink-0 text-[var(--muted-foreground)]">
          <span className="max-sm:sr-only">Last online </span>
          {timeAgo(robot.lastOnlineAt)}
        </span>
      ) : null}
    </Link>
  );
}
