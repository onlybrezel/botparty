'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PersonRef, RestrictionEntry, RobotActivity, RoomAction } from '@botparty/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot } from '@/lib/api/owner';
import { timeAgo } from '@/lib/relative-time';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { formatCountdown } from '@/lib/utils';
import { Field, Section } from './field';
import { isLive } from './robot-form';

const LENGTHS = [
  { label: '10 minutes', seconds: 600 },
  { label: '1 hour', seconds: 3_600 },
  { label: '1 day', seconds: 86_400 },
  { label: '7 days', seconds: 604_800 },
  { label: 'For good', seconds: 0 },
];

const muted = 'text-sm text-[var(--muted-foreground)]';
const listClass = 'divide-y divide-[var(--border)] border-t border-[var(--border)]';
const nameOf = (person: Pick<PersonRef, 'username' | 'displayName'>) => person.displayName ?? person.username;
const count = (value: number, one: string, many: string) => `${value.toLocaleString('en')} ${value === 1 ? one : many}`;

/** "1 h 20 min", "4 min", "35 s" */
export function driveTime(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60).toLocaleString('en')} h${rest > 0 ? ` ${rest} min` : ''}`;
}

const dateOf = (value: string) =>
  new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function restrictionText({ action, createdAt, expiresAt }: RestrictionEntry) {
  if (action === 'BAN' && !expiresAt) return `Banned since ${dateOf(createdAt)}`;
  const kind = action === 'BAN' ? 'Banned' : 'Timed out';
  return expiresAt ? `${kind} until ${dateOf(expiresAt)}` : `${kind} since ${dateOf(createdAt)}`;
}

function TimeLeft({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{formatCountdown(Date.parse(endsAt) - now)} left</span>;
}

function PersonRow({ name, detail, children }: { name: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold">{name}</p>
        {detail ? <p className={`break-words ${muted}`}>{detail}</p> : null}
      </div>
      {children}
    </li>
  );
}

function RestrictDialog({
  person,
  onSubmit,
  onClose,
}: {
  person: PersonRef;
  onSubmit: (seconds: number, reason: string) => void;
  onClose: () => void;
}) {
  const [seconds, setSeconds] = useState(LENGTHS[0]?.seconds ?? 0);
  const [reason, setReason] = useState('');
  const ban = seconds === 0;
  return (
    <Dialog
      open
      title={`Time out or ban ${nameOf(person)}`}
      description={ban ? 'They can no longer watch, chat or drive here.' : 'They can watch, but not chat or drive here.'}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(seconds, reason.trim());
        }}
      >
        <Field label="How long">
          {(props) => (
            <Select {...props} value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
              {LENGTHS.map((length) => (
                <option key={length.seconds} value={length.seconds}>
                  {length.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Reason (optional)">
          {(props) => (
            <Input
              {...props}
              autoComplete="off"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" className="h-11 min-w-28">
            {ban ? 'Ban' : 'Time out'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ActivityTab({ robot }: { robot: OwnerRobot }) {
  const [activity, setActivity] = useState<RobotActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<PersonRef | null>(null);
  // Only the newest question counts, so an older answer never brings back what was just changed.
  const asked = useRef(0);
  const running = useRef(new Set<string>());
  const line = useRef<HTMLDivElement>(null);
  const restrictions = useRef<HTMLDivElement>(null);
  const live = isLive(robot);

  const load = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    try {
      const next = await ownerApi.getActivity(robot.id);
      if (mine !== asked.current) return;
      setActivity(next);
      setError(null);
    } catch (failure) {
      if (mine === asked.current) setError(readError(failure, 'Could not load the activity.').message);
    }
  }, [robot.id]);
  useVisibilityPolling(load, { intervalMs: 5_000 });

  if (!activity) {
    return (
      <Section title="Right now">
        {error ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm">{error}</p>
            <Button type="button" variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : (
          <p className={`animate-late ${muted}`}>Loading...</p>
        )}
      </Section>
    );
  }

  const { driver, turnEndsAt, stoppedBy, week, recentDrivers } = activity;
  const blocked = activity.restrictions.filter((entry) => entry.active);

  /** A second press while the first one runs does nothing. The key keeps the emergency stop free of other actions. */
  const run = async (key: string, task: () => Promise<unknown>, done: string) => {
    if (running.current.has(key)) return false;
    running.current.add(key);
    try {
      await task();
      pushToast(done, 'success');
      await load();
      return true;
    } catch (failure) {
      pushToast(readError(failure, 'That did not work.').message, 'error', 3200);
      return false;
    } finally {
      running.current.delete(key);
    }
  };

  const room = (action: RoomAction, done: string, question?: string) => {
    if (question && !window.confirm(question)) return;
    void run(action, () => ownerApi.runRoomAction(robot.id, action), done);
  };

  const removeFromLine = async (person: PersonRef) => {
    if (await run(person.id, () => ownerApi.removeFromLine(robot.id, person.id), `${nameOf(person)} is out of the line.`)) {
      line.current?.focus();
    }
  };

  const restrict = async (person: PersonRef, seconds: number, reason: string) => {
    const done = await run(
      person.id,
      () =>
        api.moderation.moderateRobotUser(robot.id, {
          targetUserId: person.id,
          action: seconds === 0 ? 'BAN' : 'TIMEOUT',
          ...(seconds === 0 ? {} : { durationSec: seconds }),
          ...(reason ? { reason } : {}),
        }),
      seconds === 0 ? `${nameOf(person)} is banned.` : `${nameOf(person)} is timed out.`,
    );
    if (done) setTarget(null);
  };

  const lift = async ({ user, action }: RestrictionEntry) => {
    const done = await run(
      user.id,
      () => api.moderation.moderateRobotUser(robot.id, { targetUserId: user.id, action: 'UNBAN' }),
      `The ${action === 'BAN' ? 'ban' : 'timeout'} of ${nameOf(user)} is lifted.`,
    );
    if (done) restrictions.current?.focus();
  };

  return (
    <>
      <Section title="Right now">
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2 text-[15px]">
            {driver ? (
              <>
                <span className="min-w-0 break-words font-semibold">{driver.username} is driving</span>
                {turnEndsAt ? <TimeLeft key={turnEndsAt} endsAt={turnEndsAt} /> : null}
              </>
            ) : (
              <span className="font-semibold">{live ? 'Nobody is driving.' : 'The robot is offline.'}</span>
            )}
          </p>
          {live || activity.watching > 0 ? (
            <p className={`mt-0.5 ${muted}`}>
              {activity.watching.toLocaleString('en')} watching, {activity.line.length} in line
            </p>
          ) : null}
        </div>
        {live || stoppedBy ? (
          <div className="flex flex-wrap gap-2">
            {stoppedBy ? (
              <Button
                type="button"
                onClick={() => room('release-stop', 'Driving is allowed again.', 'Allow driving again?')}
              >
                Allow driving
              </Button>
            ) : (
              <Button type="button" variant="destructive" onClick={() => room('stop', 'The robot is stopped.')}>
                Emergency stop
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              disabled={!driver}
              onClick={() => room('end-turn', 'The turn is over.', `End the turn of ${driver?.username ?? ''}?`)}
            >
              End turn
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={activity.line.length === 0}
              onClick={() => room('clear-line', 'The line is empty.', 'Remove everyone from the line?')}
            >
              Clear line
            </Button>
          </div>
        ) : null}
        {/* Below the buttons, so they stay under the pointer. */}
        {stoppedBy ? (
          <p role="status" className="text-sm font-semibold text-red-700 dark:text-red-300">
            Emergency stop is on. Pressed by {stoppedBy}.
          </p>
        ) : null}
        {activity.line.length > 0 ? (
          <div ref={line} tabIndex={-1} role="group" aria-label="Line" className="max-h-80 overflow-y-auto outline-none">
            <ol className={listClass}>
              {activity.line.map((person) => (
                <PersonRow
                  key={person.id}
                  name={
                    <>
                      <span className="mr-2 font-normal tabular-nums text-[var(--muted-foreground)]">{person.position}.</span>
                      {nameOf(person)}
                    </>
                  }
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="touch-target"
                    aria-label={`Remove ${nameOf(person)}`}
                    onClick={() => void removeFromLine(person)}
                  >
                    Remove
                  </Button>
                </PersonRow>
              ))}
            </ol>
          </div>
        ) : null}
      </Section>

      <Section title="This week">
        <p className="text-[15px]">
          {week.turns === 0
            ? 'No turns this week.'
            : `${count(week.turns, 'turn', 'turns')} by ${count(week.people, 'person', 'people')}, ${driveTime(week.driveMs)} of driving.`}
        </p>
      </Section>

      <Section title="Last drivers">
        {recentDrivers.length === 0 ? (
          <p className={muted}>Nobody has driven yet.</p>
        ) : (
          <ul className={listClass}>
            {recentDrivers.map((person) => {
              const entry = blocked.find(({ user }) => user.id === person.id);
              return (
                <PersonRow
                  key={person.id}
                  name={nameOf(person)}
                  detail={`${count(person.turns, 'turn', 'turns')}, ${driveTime(person.driveMs)}, ${timeAgo(person.lastAt)}`}
                >
                  {person.id === robot.owner.id ? null : entry ? (
                    <span className={`px-3 ${muted}`}>{entry.action === 'BAN' ? 'Banned' : 'Timed out'}</span>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="touch-target"
                      aria-label={`Time out or ban ${nameOf(person)}`}
                      onClick={() => setTarget(person)}
                    >
                      Time out or ban
                    </Button>
                  )}
                </PersonRow>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Bans and timeouts">
        <div ref={restrictions} tabIndex={-1} role="group" aria-label="Bans and timeouts" className="outline-none">
          {blocked.length === 0 ? (
            <p className={muted}>None.</p>
          ) : (
            <ul className={listClass}>
              {blocked.map((entry) => (
                <PersonRow
                  key={entry.id}
                  name={nameOf(entry.user)}
                  detail={`${restrictionText(entry)}${entry.reason ? `: ${entry.reason}` : ''}`}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="touch-target"
                    aria-label={`Lift the ${entry.action === 'BAN' ? 'ban' : 'timeout'} of ${nameOf(entry.user)}`}
                    onClick={() => void lift(entry)}
                  >
                    Lift
                  </Button>
                </PersonRow>
              ))}
            </ul>
          )}
        </div>
      </Section>

      {target ? (
        <RestrictDialog
          person={target}
          onSubmit={(seconds, reason) => void restrict(target, seconds, reason)}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </>
  );
}
