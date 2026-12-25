import type { Viewer } from './types';

const SHOWN = 8;

export function RoomViewers({ viewers, viewerId }: { viewers: Viewer[]; viewerId: string }) {
  if (viewers.length === 0) return null;
  // Your own name comes first, so it does not disappear behind "and 3 more".
  const sorted = [...viewers].sort((a, b) => Number(b.userId === viewerId) - Number(a.userId === viewerId));
  return (
    <section aria-label="Watching" className="text-[15px] lg:border-b lg:border-[var(--border)] lg:pb-4">
      <h2 className="text-[17px] font-bold">Watching</h2>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
        {sorted.slice(0, SHOWN).map((viewer) => (
          <li key={viewer.userId} className="max-w-full truncate">
            {viewer.userId === viewerId ? 'You' : viewer.username}
          </li>
        ))}
        {viewers.length > SHOWN && (
          <li className="text-[var(--muted-foreground)]">and {viewers.length - SHOWN} more</li>
        )}
      </ul>
    </section>
  );
}
