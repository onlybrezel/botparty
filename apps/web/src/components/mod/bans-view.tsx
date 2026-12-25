'use client';

import type { ReactNode } from 'react';
import type { PersonRef, RestrictionEntry } from '@botparty/shared';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { endsText, formatTime, ListState, useAction, useLoad } from './common';
import { PersonLink } from './where';

type Restriction = Pick<RestrictionEntry, 'id' | 'reason' | 'expiresAt'> & {
  action: string;
  user: PersonRef;
  robot: { id: string; name: string };
};

export function RestrictionRow({
  entry,
  who,
  active = true,
  busy,
  run,
  onLifted,
}: {
  entry: Restriction;
  who?: ReactNode;
  active?: boolean;
  busy: boolean;
  run: ReturnType<typeof useAction>['run'];
  onLifted: () => unknown;
}) {
  const ban = entry.action === 'BAN';
  const { user, robot, reason, expiresAt } = entry;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-[15px]">
      <div className="min-w-0 flex-1 basis-52">
        <p className="break-words">
          {who ? <>{who} {ban ? 'banned from' : 'timed out from'} </> : ban ? 'Banned from ' : 'Timed out from '}
          <span className="font-semibold">{robot.name}</span>
        </p>
        <p className="mt-0.5 break-words text-sm text-[var(--muted-foreground)]">
          <span title={expiresAt ? formatTime(expiresAt) : undefined}>{active ? endsText(expiresAt) : 'Over'}</span>
          {reason ? `, ${reason}` : ''}
        </p>
      </div>
      {active ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-label={`Lift ${ban ? 'ban' : 'timeout'} for ${user.username} in ${robot.name}`}
          onClick={() =>
            void run(
              () => api.moderation.moderateRobotUser(robot.id, { targetUserId: user.id, action: 'UNBAN' }),
              `${user.username} can join ${robot.name} again.`,
              onLifted,
            )
          }
        >
          {ban ? 'Lift ban' : 'Lift timeout'}
        </Button>
      ) : null}
    </li>
  );
}

const fetchRestrictions = async () => (await api.moderation.getModerationOverview()).activeRestrictions;

export function BansView() {
  const [state, load] = useLoad(fetchRestrictions);
  const { busy, run } = useAction();
  return (
    <ListState state={state} retry={load} empty="Nobody is banned or timed out.">
      {(entries) => (
        <ul className="divide-y divide-[var(--border)] border-b border-[var(--border)]">
          {entries.map((entry) => (
            <RestrictionRow
              key={entry.id}
              entry={entry}
              who={<PersonLink person={entry.user} />}
              busy={busy}
              run={run}
              onLifted={load}
            />
          ))}
        </ul>
      )}
    </ListState>
  );
}
