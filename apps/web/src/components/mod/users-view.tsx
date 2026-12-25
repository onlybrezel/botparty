'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { Filters, ListState, useLoad } from './common';
import { ROLE_LABELS, showCredits } from './edit-user';
import { PersonView } from './person-view';
import { changeWhere, goTo, useWhere } from './where';

type StaffUser = Awaited<ReturnType<typeof api.users.getAdminUsers>>[number];

const LIMIT = 250;
const FILTERS = { all: 'All', staff: 'Staff', deactivated: 'Deactivated' } as const;
type Filter = keyof typeof FILTERS;

const MATCHES: Record<Filter, (user: StaffUser) => boolean> = {
  all: () => true,
  staff: (user) => user.role !== 'USER',
  deactivated: (user) => !user.isActive,
};

function UserList({ isAdmin, filter }: { isAdmin: boolean; filter: Filter }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const fetchUsers = useCallback(
    () => api.users.getAdminUsers({ ...(search ? { q: search } : {}), limit: LIMIT }),
    [search],
  );
  const [state, load] = useLoad(fetchUsers, 60_000);

  return (
    <div className="space-y-4">
      <Input
        type="search"
        aria-label="Search users"
        placeholder={isAdmin ? 'Search by name or email' : 'Search by name'}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Filters
        label="Which users"
        options={FILTERS}
        value={filter}
        onChange={(next) => changeWhere({ view: 'users', filter: next === 'all' ? undefined : next })}
      />
      <ListState state={state} retry={load} isEmpty={(users) => !users.some(MATCHES[filter])} empty="No users found.">
        {(users) => (
          <>
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {users.filter(MATCHES[filter]).map((user) => (
                <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => goTo({ view: 'users', person: user.id })}
                    className={`flex w-full items-center gap-3 py-2.5 text-left text-[15px] transition-colors hover:bg-[var(--muted)] ${
                      user.isActive ? '' : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
                      <span className="min-w-0 flex-1 basis-40 truncate font-semibold">
                        {user.displayName ?? user.username}
                      </span>
                      <span className="min-w-0 basis-full truncate text-sm text-[var(--muted-foreground)] sm:basis-56">
                        {user.email ?? `@${user.username}`}
                      </span>
                    </span>
                    {showCredits && isAdmin ? <span className="text-sm">{user.credits ?? 0} credits</span> : null}
                    {user.isActive ? null : <Badge tone="warning">Deactivated</Badge>}
                    <span className="shrink-0 text-sm sm:w-20">{ROLE_LABELS[user.role] ?? user.role}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {users.length === LIMIT ? (
              <p className="text-sm text-[var(--muted-foreground)]">
                Only the newest {LIMIT} accounts are listed. Search to find older ones.
              </p>
            ) : null}
          </>
        )}
      </ListState>
    </div>
  );
}

export function UsersView({ isAdmin }: { isAdmin: boolean }) {
  const { person, filter } = useWhere();
  if (person) return <PersonView key={person} id={person} isAdmin={isAdmin} />;
  return <UserList isAdmin={isAdmin} filter={filter && filter in FILTERS ? (filter as Filter) : 'all'} />;
}
