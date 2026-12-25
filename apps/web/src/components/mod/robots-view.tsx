'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { LIMITS } from '@botparty/shared/constants';
import { Field } from '@/components/dashboard/field';
import { ENTRY_LABELS, entryChoice, isLive } from '@/components/dashboard/robot-form';
import { RobotStatusBadge, sortLiveFirst } from '@/components/dashboard/robot-list';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Menu } from '@/components/ui/menu';
import { api } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { askTakeOffline, Filters, ListState, smallLink, useAction, useLoad } from './common';
import { MessageDialog } from './message-dialog';
import { changeWhere, goTo, useWhere } from './where';

type StaffRobot = Pick<
  OwnerRobot,
  'id' | 'name' | 'slug' | 'description' | 'status' | 'visibility' | 'accessMode' | 'takenOffline'
> & { owner: { username: string; displayName: string | null } };

function EditRobot({
  robot,
  onDone,
  onCancel,
}: {
  robot: StaffRobot;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(robot.name);
  const [description, setDescription] = useState(robot.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      pushToast(done, 'success');
      await onDone();
    } catch (failure) {
      setError(readError(failure, 'Could not save.').message);
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Enter a name.');
      return;
    }
    void run(
      () =>
        ownerApi.updateRobotAsStaff(robot.id, {
          name: name.trim(),
          description: description.trim(),
        }),
      'Robot saved.',
    );
  };

  const remove = () => {
    if (!window.confirm(`Delete ${robot.name}? This cannot be undone.`)) return;
    void run(() => api.robots.deleteRobotAsStaff(robot.id), `${robot.name} was deleted.`);
  };

  return (
    <form onSubmit={save} className="basis-full space-y-4 rounded-lg bg-[var(--background)] p-4">
      <Field label="Name" error={error}>
        {(props) => (
          <Input
            {...props}
            maxLength={LIMITS.MAX_ROBOT_NAME_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Description">
        {(props) => (
          <textarea
            {...props}
            rows={3}
            maxLength={LIMITS.MAX_ROBOT_DESCRIPTION_LENGTH}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save robot
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" className="ml-auto" disabled={busy} onClick={remove}>
          Delete robot
        </Button>
      </div>
    </form>
  );
}

// The owner's own label says "me", which would be the moderator here.
const entryText = (robot: StaffRobot) => {
  const choice = entryChoice(robot);
  return choice === 'PEOPLE'
    ? 'only the owner and people they add'
    : ENTRY_LABELS[choice].toLowerCase();
};

const FILTERS = {
  all: 'All',
  live: 'Live',
  offline: 'Offline',
  private: 'Private',
  blocked: 'Taken offline',
} as const;
type Filter = keyof typeof FILTERS;

const MATCHES: Record<Filter, (robot: StaffRobot) => boolean> = {
  all: () => true,
  live: (robot) => isLive(robot) && !robot.takenOffline,
  offline: (robot) => !isLive(robot) && !robot.takenOffline,
  private: (robot) => robot.visibility === 'PRIVATE',
  blocked: (robot) => Boolean(robot.takenOffline),
};

const fetchRobots = async () =>
  sortLiveFirst((await api.moderation.getModerationOverview()).robots as StaffRobot[]);

export function RobotsView({ isAdmin }: { isAdmin: boolean }) {
  const [state, load] = useLoad(fetchRobots);
  const { busy, run } = useAction();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [writeTo, setWriteTo] = useState<StaffRobot | null>(null);
  const chosen = useWhere().filter;
  const filter = chosen && chosen in FILTERS ? (chosen as Filter) : 'all';

  const setOffline = (robot: StaffRobot, offline: boolean) => {
    if (offline && !askTakeOffline(robot.name)) return;
    void run(
      () => (offline ? ownerApi.takeRobotOffline(robot.id) : ownerApi.allowRobotAgain(robot.id)),
      offline ? `${robot.name} is offline.` : `${robot.name} is allowed again.`,
      load,
    );
  };

  const words = query.trim().toLowerCase();
  const isShown = (robot: StaffRobot) =>
    MATCHES[filter](robot) &&
    [robot.name, robot.slug, robot.owner.username, robot.owner.displayName ?? ''].some((value) =>
      value.toLowerCase().includes(words),
    );

  return (
    <div className="space-y-4">
      <Input
        type="search"
        aria-label="Search robots"
        placeholder="Search by name or owner"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Filters
        label="Which robots"
        options={FILTERS}
        value={filter}
        onChange={(next) => changeWhere({ view: 'robots', filter: next === 'all' ? undefined : next })}
      />
      <ListState state={state} retry={load} isEmpty={(robots) => !robots.some(isShown)} empty="No robots found.">
        {(robots) => (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {robots.filter(isShown).map((robot) => (
              <li key={robot.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-48 text-sm">
                  <p className="truncate text-[15px] font-semibold">{robot.name}</p>
                  <p className="truncate text-[var(--muted-foreground)]">
                    {robot.owner.username}, {entryText(robot)}
                  </p>
                </div>
                <RobotStatusBadge robot={robot} />
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <Link
                    href={`/robot/${robot.owner.username}/${robot.slug}`}
                    prefetch={false}
                    aria-label={`Open room of ${robot.name}`}
                    className={smallLink}
                  >
                    Open room
                  </Link>
                  {isAdmin ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`Edit ${robot.name}`}
                      aria-expanded={editing === robot.id}
                      onClick={() => setEditing(editing === robot.id ? null : robot.id)}
                    >
                      Edit
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant={robot.takenOffline ? 'default' : 'secondary'}
                    size="sm"
                    disabled={busy}
                    aria-label={`${robot.takenOffline ? 'Allow again' : 'Take offline'}: ${robot.name}`}
                    onClick={() => setOffline(robot, !robot.takenOffline)}
                  >
                    {robot.takenOffline ? 'Allow again' : 'Take offline'}
                  </Button>
                  <div className="ml-auto">
                    <Menu
                      label={`More for ${robot.name}`}
                      items={[
                        { label: 'Message owner', onSelect: () => setWriteTo(robot) },
                        ...(robot.visibility === 'PRIVATE'
                          ? []
                          : [{ label: 'Show chat', onSelect: () => goTo({ view: 'chat', robot: robot.id }) }]),
                      ]}
                    />
                  </div>
                </div>
                {editing === robot.id ? (
                  <EditRobot
                    robot={robot}
                    onCancel={() => setEditing(null)}
                    onDone={async () => {
                      setEditing(null);
                      await load();
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </ListState>
      {writeTo ? (
        <MessageDialog
          title={`Message the owner of ${writeTo.name}`}
          send={(text) => api.moderation.messageOwner(writeTo.id, text)}
          onClose={() => setWriteTo(null)}
        />
      ) : null}
    </div>
  );
}
