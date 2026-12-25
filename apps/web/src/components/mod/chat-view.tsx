'use client';

import { useCallback, useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { StaffChatMessage } from '@botparty/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Menu } from '@/components/ui/menu';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';
import { Ago, Filters, ListState, MoreButton, useAction, useLoad, usePages, useRobots } from './common';
import { RestrictDialog, type RestrictTarget } from './restrict-dialog';
import { changeWhere, isGuest, PersonLink, useWhere } from './where';

const FILTERS = { all: 'Messages', blocked: 'Blocked messages' } as const;
const listClass = 'divide-y divide-[var(--border)] border-y border-[var(--border)]';

function Messages({ robotId, userId, search }: { robotId: string | undefined; userId: string | undefined; search: string }) {
  const fetchPage = useCallback(
    async (before?: string) => {
      const page = await api.moderation.getChat({ robotId, userId, q: search, before });
      return { items: page.messages, next: page.nextBefore };
    },
    [robotId, userId, search],
  );
  const { state, load, more } = usePages(fetchPage, 15_000);
  const { busy, run } = useAction();
  const [target, setTarget] = useState<RestrictTarget | null>(null);

  const remove = (message: StaffChatMessage) => {
    if (!window.confirm(`Remove this message from ${message.user.username}?\n\n${message.content}`)) return;
    void run(() => api.moderation.removeMessage(message.id), 'Message removed.', load);
  };

  return (
    <>
      <ListState
        state={state}
        retry={load}
        isEmpty={(page) => page.items.length === 0}
        empty={
          search || robotId || userId ? 'No messages found. Try another word or robot.' : 'Nobody has written yet.'
        }
      >
        {(page) => (
          <ul className={listClass}>
            {page.items.map((message) => (
              <li key={message.id} className="flex items-start gap-3 py-2.5">
                <div className={`min-w-0 flex-1 text-[15px] ${message.removed ? 'text-[var(--muted-foreground)]' : ''}`}>
                  <p className="text-sm text-[var(--muted-foreground)]">
                    <span className="text-[var(--foreground)]">
                      <PersonLink person={message.user} />
                    </span>{' '}
                    in {message.robot.name}, <Ago at={message.createdAt} />
                  </p>
                  <p className="mt-0.5 break-words">
                    {message.removed ? <span className="font-semibold">Removed: </span> : null}
                    {message.content}
                  </p>
                </div>
                <div className="flex shrink-0">
                  {message.removed ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="w-11"
                      title="Remove"
                      disabled={busy}
                      aria-label={`Remove message from ${message.user.username}`}
                      onClick={() => remove(message)}
                    >
                      <Trash2 className="h-[18px] w-[18px]" aria-hidden="true" />
                    </Button>
                  )}
                  <Menu
                    label={`More for message from ${message.user.username}`}
                    items={[
                      {
                        label: 'Time out or ban',
                        onSelect: () => setTarget({ person: message.user, robot: message.robot }),
                      },
                      ...(userId
                        ? []
                        : [
                            {
                              label: `Only messages from ${message.user.username}`,
                              onSelect: () =>
                                changeWhere({ view: 'chat', robot: robotId, person: message.user.id }),
                            },
                          ]),
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </ListState>
      <MoreButton more={more} label="Show older messages" />
      {target ? <RestrictDialog target={target} onClose={() => setTarget(null)} onDone={load} /> : null}
    </>
  );
}

function AllMessages() {
  const { robot, person } = useWhere();
  const robots = useRobots().filter((entry) => entry.visibility !== 'PRIVATE');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [name, setName] = useState<{ id: string; username: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (!person) return;
    let active = true;
    api.moderation
      .getPerson(person)
      .then((details) => active && setName(details))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [person]);

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_16rem]">
        <Input
          type="search"
          aria-label="Search messages"
          placeholder="Search in messages"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Select
          aria-label="Robot"
          value={robot ?? ''}
          onChange={(event) => changeWhere({ view: 'chat', person, robot: event.target.value || undefined })}
        >
          <option value="">All robots</option>
          {robots.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </Select>
      </div>
      {person ? (
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-2 rounded-lg bg-[var(--secondary)] px-3 text-sm font-medium text-[var(--secondary-foreground)]"
          onClick={() => changeWhere({ view: 'chat', robot })}
        >
          <span className="truncate">Only from {name?.id === person ? name.username : 'one person'}</span>
          <X className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="sr-only">, show everybody</span>
        </button>
      ) : null}
      <Messages key={`${robot}-${person}-${search}`} robotId={robot} userId={person} search={search} />
    </>
  );
}

const fetchBlocked = async () => (await api.moderation.getGlobalProfanityOverview()).events;

function BlockedMessages() {
  const [state, load] = useLoad(fetchBlocked);
  const [target, setTarget] = useState<RestrictTarget | null>(null);
  return (
    <>
      <ListState state={state} retry={load} empty="No blocked messages. Messages with blocked words appear here.">
        {(events) => (
          <ul className={listClass}>
            {events.map((event) => (
              <li
                key={`${event.ts}-${event.userId}-${event.content}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5"
              >
                <div className="min-w-0 flex-1 basis-64 text-[15px]">
                  <p className="text-sm text-[var(--muted-foreground)]">
                    <span className="text-[var(--foreground)]">
                      <PersonLink person={{ id: event.userId, username: event.username }} />
                    </span>
                    {isGuest(event.userId) ? ' (guest)' : ''} in {event.robotName},{' '}
                    <Ago at={new Date(event.ts).toISOString()} />
                  </p>
                  <p className="mt-0.5 break-words">{event.content}</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setTarget({
                      person: { id: event.userId, username: event.username },
                      robot: { id: event.robotId, name: event.robotName },
                      reason: 'Blocked message',
                    })
                  }
                >
                  Time out or ban
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ListState>
      {target ? <RestrictDialog target={target} onClose={() => setTarget(null)} onDone={load} /> : null}
    </>
  );
}

export function ChatView() {
  const blocked = useWhere().filter === 'blocked';
  return (
    <div className="space-y-4">
      <Filters
        label="Which messages"
        options={FILTERS}
        value={blocked ? 'blocked' : 'all'}
        onChange={(filter) => changeWhere({ view: 'chat', filter: filter === 'blocked' ? filter : undefined })}
      />
      {blocked ? <BlockedMessages /> : <AllMessages />}
    </div>
  );
}
