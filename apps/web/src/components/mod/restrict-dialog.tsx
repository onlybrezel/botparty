'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { useRobots } from './common';

const DURATIONS = [
  { label: '10 minutes', seconds: 600 },
  { label: '1 hour', seconds: 3_600 },
  { label: '1 day', seconds: 86_400 },
  { label: '7 days', seconds: 7 * 86_400 },
  { label: '30 days', seconds: 30 * 86_400 },
  { label: 'For good', seconds: null },
] as const;
const REASONS = ['Spam', 'Hate or harassment', 'Sexual content', 'Dangerous driving'];

const choice =
  'inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[var(--control-border)] px-3 text-sm font-medium transition-colors hover:bg-[var(--muted)]';

export type RestrictTarget = {
  person: { id: string; username: string };
  /** Missing when a person is chosen without a room. */
  robot?: { id: string; name: string } | undefined;
  reason?: string;
};

function RobotChoice({ value, onChange }: { value: string; onChange: (id: string, name: string) => void }) {
  const robots = useRobots();
  return (
    <div className="space-y-2">
      <Label htmlFor="restrict-robot">Robot</Label>
      <Select
        id="restrict-robot"
        required
        value={value}
        onChange={(event) =>
          onChange(event.target.value, robots.find((robot) => robot.id === event.target.value)?.name ?? '')
        }
      >
        <option value="">Choose a robot</option>
        {robots.map((robot) => (
          <option key={robot.id} value={robot.id}>
            {robot.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function RestrictDialog({
  target,
  onClose,
  onDone,
}: {
  target: RestrictTarget;
  onClose: () => void;
  onDone: () => unknown;
}) {
  const { person } = target;
  const [robot, setRobot] = useState(target.robot ?? { id: '', name: '' });
  const [seconds, setSeconds] = useState<number | null>(600);
  const [reason, setReason] = useState(target.reason ?? '');
  const [removeChat, setRemoveChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ban = seconds === null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.moderation.moderateRobotUser(robot.id, {
        targetUserId: person.id,
        action: ban ? 'BAN' : 'TIMEOUT',
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(ban ? {} : { durationSec: seconds }),
      });
    } catch (failure) {
      setError(readError(failure, 'That did not work.').message);
      setBusy(false);
      return;
    }
    pushToast(
      ban ? `${person.username} is banned from ${robot.name}.` : `${person.username} is timed out from ${robot.name}.`,
      'success',
    );
    if (removeChat) {
      try {
        await api.moderation.removeChatMessages({ userId: person.id, robotId: robot.id });
      } catch (failure) {
        const { message } = readError(failure, 'Try again.');
        pushToast(`The chat messages were not removed. ${message}`, 'error', 5000);
      }
    }
    onClose();
    await onDone();
  };

  return (
    <Dialog
      open
      title={`Time out or ban ${person.username}`}
      description={
        ban
          ? `They can no longer enter the room of ${robot.name || 'this robot'}.`
          : `They can still watch ${robot.name || 'this robot'}, but not chat or drive.`
      }
      onClose={onClose}
    >
      <form className="space-y-5" onSubmit={(event) => void submit(event)}>
        {target.robot ? null : (
          <RobotChoice value={robot.id} onChange={(id, name) => setRobot({ id, name })} />
        )}
        <fieldset>
          <legend className="mb-2 text-[15px] font-semibold leading-tight">How long</legend>
          <div className="grid grid-cols-3 gap-2">
            {DURATIONS.map((duration) => (
              <label
                key={duration.label}
                className={`${choice} justify-center has-checked:border-[var(--primary)] has-checked:bg-[var(--secondary)] has-checked:text-[var(--secondary-foreground)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--ring)]`}
              >
                <input
                  type="radio"
                  name="duration"
                  className="sr-only"
                  checked={seconds === duration.seconds}
                  onChange={() => setSeconds(duration.seconds)}
                />
                {duration.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="space-y-2">
          <Label htmlFor="restrict-reason">Reason</Label>
          <Input
            id="restrict-reason"
            maxLength={500}
            autoComplete="off"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {REASONS.map((entry) => (
              <button key={entry} type="button" className={choice} onClick={() => setReason(entry)}>
                {entry}
              </button>
            ))}
          </div>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px]">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--primary)]"
            checked={removeChat}
            onChange={(event) => setRemoveChat(event.target.checked)}
          />
          Also remove their chat messages
        </label>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={ban ? 'destructive' : 'default'} disabled={busy || !robot.id}>
            {ban ? 'Ban' : 'Time out'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
