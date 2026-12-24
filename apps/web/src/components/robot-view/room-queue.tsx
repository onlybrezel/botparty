import type { ActiveSessionState, QueueEntry } from './types';

type Props = {
  waiting: QueueEntry[];
  turn: Pick<ActiveSessionState, 'userId' | 'username'> | null;
  viewerId: string;
  canVote: boolean;
  votingForUserId: string | null;
  onVote: (userId: string) => void;
};

const SHOWN = 5;

export function RoomQueue({ waiting, turn, viewerId, canVote, votingForUserId, onVote }: Props) {
  if (!turn && waiting.length === 0) return null;
  const nameOf = (entry: { userId: string; username: string }) =>
    entry.userId === viewerId ? 'You' : entry.username;

  return (
    <section aria-label="Queue" className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-sm">
      {turn && (
        <p className="truncate">
          <span className="text-[var(--muted-foreground)]">Driving now:</span> {nameOf(turn)}
        </p>
      )}
      {waiting.length > 0 &&
        (canVote ? (
          <ol className="mt-1 divide-y divide-[var(--border)]">
            {waiting.slice(0, SHOWN).map((entry, index) => (
              <li key={entry.userId} className="flex min-h-11 items-center gap-2">
                <span className="text-[var(--muted-foreground)]">{index + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{nameOf(entry)}</span>
                <span className="text-xs text-[var(--muted-foreground)]">
                  {entry.votes ?? 0} {entry.votes === 1 ? 'vote' : 'votes'}
                </span>
                {entry.userId !== viewerId && (
                  <button
                    type="button"
                    aria-label={`Vote for ${entry.username}`}
                    disabled={votingForUserId !== null}
                    onClick={() => onVote(entry.userId)}
                    className="rounded-lg border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--primary)] disabled:opacity-60"
                  >
                    Vote
                  </button>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="truncate">
            <span className="text-[var(--muted-foreground)]">Next:</span>{' '}
            {waiting.slice(0, SHOWN).map(nameOf).join(', ')}
          </p>
        ))}
      {waiting.length > SHOWN && (
        <p className="text-xs text-[var(--muted-foreground)]">and {waiting.length - SHOWN} more</p>
      )}
    </section>
  );
}
