import Link from 'next/link';
import type { RobotPublic } from '@botparty/shared';

export function RoomAbout({ robot }: { robot: Pick<RobotPublic, 'description' | 'owner' | 'tags'> }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--muted-foreground)] sm:hidden">
        by {robot.owner.displayName ?? robot.owner.username}
      </p>
      {robot.description && (
        <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--muted-foreground)]">
          {robot.description}
        </p>
      )}
      {robot.tags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {robot.tags.map((tag) => (
            <Link
              key={tag}
              href={`/?tag=${encodeURIComponent(tag)}`}
              prefetch={false}
              className="rounded-full bg-[var(--secondary)] px-3 py-1 text-xs text-[var(--secondary-foreground)] transition hover:bg-[var(--muted)]"
            >
              {tag}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
