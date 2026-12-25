'use client';

import type { ReactNode } from 'react';
import type { ModerationLogEntry } from '@botparty/shared';
import { api } from '@/lib/api';
import { ListState, MoreButton, usePages } from './common';
import { PersonLink } from './where';

/** What stands before and after the name, and what to write when the name is missing. */
const SENTENCES: Record<string, readonly [before: string, after: string, unnamed: string]> = {
  ban: ['banned', '', 'somebody'],
  timeout: ['timed out', '', 'somebody'],
  unban: ['lifted the ban or timeout of', '', 'somebody'],
  remove_chat: ['removed the chat messages of', '', 'somebody'],
  remove_message: ['removed a message from', '', 'somebody'],
  take_robot_offline: ['took', 'offline', 'a robot'],
  allow_robot_again: ['allowed', 'again', 'a robot'],
  end_turn: ['ended the turn with', '', 'a robot'],
  clear_line: ['cleared the line of', '', 'a robot'],
  stop_robot: ['pressed the emergency stop of', '', 'a robot'],
  release_stop: ['allowed driving with', 'again', 'a robot'],
  message_owner: ['wrote to the owner of', '', 'a robot'],
  message_person: ['wrote to', '', 'somebody'],
  close_report: ['closed the report about', '', 'a deleted account or robot'],
  reopen_report: ['reopened the report about', '', 'a deleted account or robot'],
  update_user: ['changed the account of', '', 'somebody'],
  delete_user: ['deleted the account of', '', 'somebody'],
  sign_out_user: ['signed out', 'on all devices', 'somebody'],
  update_robot: ['changed the robot', '', 'without a name'],
  delete_robot: ['deleted the robot', '', 'without a name'],
};

function Sentence({ entry }: { entry: ModerationLogEntry }): ReactNode {
  const actor = entry.actor ? <PersonLink person={entry.actor} /> : 'A deleted account';
  if (entry.action === 'update_settings') return <>{actor} changed the site settings</>;
  const known = Object.hasOwn(SENTENCES, entry.action) ? SENTENCES[entry.action] : undefined;
  const target = entry.target ? <span className="font-semibold">{entry.target}</span> : known?.[2];
  if (!known) {
    return (
      <>
        {actor}: {entry.action.replaceAll('_', ' ')}
        {target ? <> ({target})</> : null}
      </>
    );
  }
  return (
    <>
      {actor} {known[0]} {target}
      {known[1] ? ` ${known[1]}` : ''}
    </>
  );
}

export function dayName(date: Date, now = new Date()) {
  const days = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { dateStyle: 'long' });
}

const fetchLog = async (before?: string) => {
  const page = await api.moderation.getLog(before);
  return { items: page.entries, next: page.nextBefore };
};

export function LogView() {
  const { state, load, more } = usePages(fetchLog, 30_000);
  return (
    <div className="space-y-4">
      <ListState
        state={state}
        retry={load}
        isEmpty={(page) => page.items.length === 0}
        empty="Nothing has been done yet. Every action of the moderators is listed here."
      >
        {(page) => {
          const days = new Map<string, ModerationLogEntry[]>();
          for (const entry of page.items) {
            const day = dayName(new Date(entry.createdAt));
            days.set(day, [...(days.get(day) ?? []), entry]);
          }
          return [...days].map(([day, entries]) => (
            <section key={day}>
              <h2 className="text-[17px] font-bold">{day}</h2>
              <ul className="mt-2 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {entries.map((entry) => (
                  <li key={entry.id} className="flex gap-4 py-2.5 text-[15px]">
                    <time
                      dateTime={entry.createdAt}
                      className="shrink-0 text-sm leading-[1.6] tabular-nums text-[var(--muted-foreground)]"
                    >
                      {new Date(entry.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </time>
                    <div className="min-w-0">
                      <p className="break-words">
                        <Sentence entry={entry} />
                      </p>
                      {entry.detail ? (
                        <p className="break-words text-sm text-[var(--muted-foreground)]">{entry.detail}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ));
        }}
      </ListState>
      <MoreButton more={more} label="Show older entries" />
    </div>
  );
}
