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
    <section aria-label="Line" className="border-b border-[var(--border)] pb-4 text-[15px] max-lg:border-0 max-lg:pb-0">
      {turn && (
        <p className="truncate">
          <span className="text-[var(--muted-foreground)]">Driving now:</span>{' '}
          <span className="font-semibold">{nameOf(turn)}</span>
        </p>
      )}
      {waiting.length > 0 && (
        <>
          <h2 className="mt-3 text-[17px] font-bold">Next in line</h2>
          <ol className="mt-1">
            {waiting.slice(0, SHOWN).map((entry, index) => (
              <li key={entry.userId} className={`flex items-center gap-2 ${canVote ? 'min-h-11' : 'min-h-7'}`}>
                <span className="tabular-nums text-[var(--muted-foreground)]">{index + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{nameOf(entry)}</span>
                {canVote && (
                  <span className="text-sm text-[var(--muted-foreground)]">
                    {entry.votes ?? 0} {entry.votes === 1 ? 'vote' : 'votes'}
                  </span>
                )}
                {canVote && entry.userId !== viewerId && (
                  <button
                    type="button"
                    aria-label={`Vote for ${entry.username}`}
                    disabled={votingForUserId !== null}
                    onClick={() => onVote(entry.userId)}
                    className="rounded-lg px-3 text-sm font-semibold text-[var(--link)] hover:bg-[var(--muted)] disabled:opacity-60"
                  >
                    Vote
                  </button>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {waiting.length > SHOWN && (
        <p className="text-sm text-[var(--muted-foreground)]">and {waiting.length - SHOWN} more</p>
      )}
    </section>
  );
}
