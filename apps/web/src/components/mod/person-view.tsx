'use client';

import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import type { PersonDetails } from '@botparty/shared';
import { RobotStatusBadge } from '@/components/dashboard/robot-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { OwnerRobot } from '@/lib/api/owner';
import { useAuth } from '@/lib/store';
import { RestrictionRow } from './bans-view';
import { Ago, ListState, LongText, useAction, useLoad } from './common';
import { EditUser, ROLE_LABELS } from './edit-user';
import { MessageDialog } from './message-dialog';
import { RestrictDialog } from './restrict-dialog';
import { goTo, ModLink } from './where';

const listClass = 'divide-y divide-[var(--border)] border-y border-[var(--border)]';

function Fact({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'col-span-2 min-w-0' : 'min-w-0'}>
      <dt className="text-sm text-[var(--muted-foreground)]">{label}</dt>
      <dd className="break-words text-[15px] font-semibold">{children}</dd>
    </div>
  );
}

function Part({ title, isEmpty, empty, children }: { title: string; isEmpty: boolean; empty: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[17px] font-bold">{title}</h3>
      {isEmpty ? (
        <p className="text-[15px] text-[var(--muted-foreground)]">{empty}</p>
      ) : (
        <ul className={listClass}>{children}</ul>
      )}
    </section>
  );
}

function Person({ person, isAdmin, reload }: { person: PersonDetails; isAdmin: boolean; reload: () => Promise<void> }) {
  const ownId = useAuth().userId;
  const { busy, run } = useAction();
  const [open, setOpen] = useState<'message' | 'restrict' | 'edit' | null>(null);
  const { id, username, displayName, isActive, lastLoginAt } = person;
  const isMe = id === ownId;

  const setActive = (active: boolean) => {
    if (!active && !window.confirm(`Deactivate ${username}? They cannot sign in until you activate the account again.`)) {
      return;
    }
    void run(
      () => api.users.updateAdminUser(id, { isActive: active }),
      active ? `${username} can sign in again.` : `${username} is deactivated.`,
      reload,
    );
  };

  const signOut = () => {
    if (!window.confirm(`Sign out ${username} on all devices?`)) return;
    void run(() => api.moderation.signOutPerson(id), `${username} is signed out on all devices.`, reload);
  };

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 break-words text-xl font-bold leading-tight">{displayName ?? username}</h2>
          <span className="text-[15px] text-[var(--muted-foreground)]">@{username}</span>
          {person.role === 'USER' ? null : <Badge>{ROLE_LABELS[person.role] ?? person.role}</Badge>}
          {isActive ? null : <Badge tone="warning">Deactivated</Badge>}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-10">
          <Fact label="Joined">
            <Ago at={person.createdAt} />
          </Fact>
          <Fact label="Last sign-in">{lastLoginAt ? <Ago at={lastLoginAt} /> : 'Never'}</Fact>
          <Fact label="Turns">{person.turns.toLocaleString()}</Fact>
          <Fact label="Messages">
            {person.messages > 0 ? (
              <ModLink to={{ view: 'chat', person: id }} className="text-[var(--link)] hover:underline">
                {person.messages.toLocaleString()}
                <span className="sr-only"> messages, show them</span>
              </ModLink>
            ) : (
              0
            )}
          </Fact>
          {person.email ? (
            <Fact wide label={person.emailVerified ? 'Email' : 'Email, not confirmed'}>{person.email}</Fact>
          ) : null}
        </dl>
        {isMe ? null : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpen('message')}>
              Send message
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpen('restrict')}>
              Time out or ban
            </Button>
            {isAdmin ? (
              <>
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={signOut}>
                  Sign out everywhere
                </Button>
                <Button
                  type="button"
                  variant={isActive ? 'destructive' : 'default'}
                  size="sm"
                  disabled={busy}
                  onClick={() => setActive(!isActive)}
                >
                  {isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </>
            ) : null}
          </div>
        )}
      </header>

      <Part title="Bans and timeouts" isEmpty={person.restrictions.length === 0} empty="None so far.">
        {person.restrictions.map((entry) => (
          <RestrictionRow
            key={entry.id}
            entry={entry}
            active={entry.active}
            busy={busy}
            run={run}
            onLifted={reload}
          />
        ))}
      </Part>

      <Part title="Reports about this person" isEmpty={person.reports.length === 0} empty="None so far.">
        {person.reports.map((report) => (
          <li key={report.id} className="space-y-1 py-3 text-[15px]">
            <p className="break-words">
              <span className="font-semibold">{report.reason}</span>
              {report.robot ? ` in ${report.robot.name}` : ''}
            </p>
            {report.details ? <LongText>{report.details}</LongText> : null}
            <p className="text-sm text-[var(--muted-foreground)]">
              {report.status === 'OPEN' ? (
                <ModLink to={{ view: 'reports' }} className="font-medium text-[var(--link)] hover:underline">
                  Open
                </ModLink>
              ) : (
                'Closed'
              )}
              , reported <Ago at={report.createdAt} />
            </p>
          </li>
        ))}
      </Part>

      <Part title="Robots" isEmpty={person.robots.length === 0} empty="No robots.">
        {person.robots.map((robot) => (
          <li key={robot.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-[15px]">
            <Link
              href={`/robot/${robot.ownerUsername}/${robot.slug}`}
              prefetch={false}
              className="min-w-0 break-words font-semibold hover:underline"
            >
              {robot.name}
            </Link>
            <RobotStatusBadge robot={{ ...robot, status: robot.status as OwnerRobot['status'] }} />
          </li>
        ))}
      </Part>

      {isAdmin ? (
        <section className="space-y-3">
          <h3 className="text-[17px] font-bold">Account</h3>
          {open === 'edit' ? (
            <EditUser
              user={person}
              onCancel={() => setOpen(null)}
              onSaved={() => {
                setOpen(null);
                void reload();
              }}
              onDeleted={() => goTo({ view: 'users' })}
            />
          ) : (
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpen('edit')}>
              Edit account
            </Button>
          )}
        </section>
      ) : null}

      {open === 'message' ? (
        <MessageDialog
          title={`Message ${username}`}
          send={(text) => api.moderation.messagePerson(id, text)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'restrict' ? (
        <RestrictDialog target={{ person }} onClose={() => setOpen(null)} onDone={reload} />
      ) : null}
    </div>
  );
}

export function PersonView({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const fetchPerson = useCallback(() => api.moderation.getPerson(id), [id]);
  const [state, load] = useLoad(fetchPerson, 30_000);
  return (
    <div className="space-y-3">
      <ModLink
        to={{ view: 'users' }}
        className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All users
      </ModLink>
      <ListState state={state} retry={load} empty="">
        {(person) => <Person person={person} isAdmin={isAdmin} reload={load} />}
      </ListState>
    </div>
  );
}
