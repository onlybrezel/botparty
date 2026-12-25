'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { LIMITS } from '@botparty/shared/constants';
import { Field, Section } from '@/components/dashboard/field';
import { ENTRY_LABELS, entryChoice } from '@/components/dashboard/robot-form';
import { RobotStatusBadge, sortLiveFirst } from '@/components/dashboard/robot-list';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';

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

export function RobotsView({ isAdmin }: { isAdmin: boolean }) {
  const [robots, setRobots] = useState<StaffRobot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRobots((await api.moderation.getModerationOverview()).robots as StaffRobot[]);
      setError(null);
    } catch (failure) {
      setError(readError(failure, 'Could not load the robots.').message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setOffline = async (robot: StaffRobot, offline: boolean) => {
    if (
      offline &&
      !window.confirm(`Take ${robot.name} offline? It is disconnected and hidden until you allow it again.`)
    ) {
      return;
    }
    setBusy(true);
    try {
      await (offline ? ownerApi.takeRobotOffline(robot.id) : ownerApi.allowRobotAgain(robot.id));
      pushToast(offline ? `${robot.name} is offline.` : `${robot.name} is allowed again.`, 'success');
      await load();
    } catch (failure) {
      pushToast(readError(failure, 'That did not work.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  const words = query.trim().toLowerCase();
  const shown = sortLiveFirst(robots ?? []).filter((robot) =>
    [robot.name, robot.slug, robot.owner.username, robot.owner.displayName ?? ''].some((value) =>
      value.toLowerCase().includes(words),
    ),
  );

  return (
    <Section title="Robots">
      <Input
        type="search"
        aria-label="Search robots"
        placeholder="Search by name or owner"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      {robots && shown.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">No robots found.</p>
      ) : null}
      <ul className="divide-y divide-[var(--border)]">
        {shown.map((robot) => (
          <li key={robot.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-48 text-sm">
              <p className="truncate font-semibold">{robot.name}</p>
              <p className="truncate text-[var(--muted-foreground)]">
                {robot.owner.username}, {entryText(robot)}
              </p>
            </div>
            <RobotStatusBadge robot={robot} />
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/robot/${robot.owner.username}/${robot.slug}`}
                aria-label={`Open room of ${robot.name}`}
                className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'touch-target' })}
              >
                Open room
              </Link>
              {isAdmin ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label={`Edit ${robot.name}`}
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
                onClick={() => void setOffline(robot, !robot.takenOffline)}
              >
                {robot.takenOffline ? 'Allow again' : 'Take offline'}
              </Button>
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
    </Section>
  );
}
