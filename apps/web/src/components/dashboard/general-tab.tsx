'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { LIMITS } from '@botparty/shared/constants';
import { RobotPicture } from '@/components/robot-picture';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api, type AllowedUserRecord } from '@/lib/api';
import { readError, type Audience, type OwnerRobot } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { CopyLine } from './copy-line';
import { Field, Section } from './field';
import {
  ENTRY_LABELS,
  inviteHref,
  isLive,
  roomHref,
  type EntryChoice,
  type FormErrors,
  type RobotForm,
} from './robot-form';
import { useRobotPicture } from './use-robot-picture';

const LiveKitPlayer = dynamic(
  () => import('@/components/livekit-player').then((module) => module.LiveKitPlayer),
  { ssr: false },
);

export type FormProps = {
  form: RobotForm;
  errors: FormErrors;
  onChange: (change: Partial<RobotForm>) => void;
};

const CHAT_PAUSES = [0, 5, 10, 30, 60];

const ENTRY_CHOICES: EntryChoice[] = ['EVERYONE', 'LINK', 'PASSWORD', 'PEOPLE'];

export function Picture({
  robot,
  onRobot,
}: {
  robot: OwnerRobot;
  onRobot: (robot: OwnerRobot) => void;
}) {
  const [video, setVideo] = useState<{ token: string; url: string; key: number } | null>(null);
  const picture = useRobotPicture(robot, video !== null, onRobot);
  const live = isLive(robot);

  const loadVideo = useCallback(async () => {
    try {
      const { token, livekitUrl } = await api.robots.getViewerToken(robot.id, false);
      setVideo((current) => ({
        token,
        url: process.env['NEXT_PUBLIC_LIVEKIT_URL'] ?? livekitUrl,
        key: (current?.key ?? 0) + 1,
      }));
    } catch {
      // The video is only an extra here. The next stall or visit tries again.
    }
  }, [robot.id]);

  useEffect(() => {
    if (live) void loadVideo();
    else setVideo(null);
  }, [live, loadVideo]);

  return (
    <Section title="Picture">
      <div className="grid gap-3 sm:max-lg:grid-cols-2">
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-[var(--muted)] text-sm text-[var(--muted-foreground)]">
          {robot.thumbnailUrl ? (
            <RobotPicture src={robot.thumbnailUrl} name={robot.name} />
          ) : (
            'No picture yet'
          )}
        </div>
        {video ? (
          <div ref={picture.previewRef} className="relative aspect-video overflow-hidden rounded-lg bg-zinc-950">
            <LiveKitPlayer
              key={video.key}
              token={video.token}
              livekitUrl={video.url}
              streamConfig={robot.metadata?.stream}
              onStreamStalled={() => void loadVideo()}
            />
          </div>
        ) : null}
      </div>
      <input
        ref={picture.fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="Picture file"
        className="hidden"
        onChange={(event) => void picture.chooseFile(event)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={picture.busy !== null}
          onClick={() => picture.fileInputRef.current?.click()}
        >
          {picture.busy === 'upload' ? 'Uploading...' : 'Upload picture'}
        </Button>
        {video ? (
          <Button
            type="button"
            variant="secondary"
            disabled={picture.busy !== null}
            onClick={() => void picture.takePicture()}
          >
            {picture.busy === 'snapshot' ? 'Taking picture...' : 'Take picture from camera'}
          </Button>
        ) : null}
        {robot.thumbnailUrl ? (
          <Button
            type="button"
            variant="ghost"
            disabled={picture.busy !== null}
            onClick={() => void picture.removePicture()}
          >
            Remove picture
          </Button>
        ) : null}
      </div>
    </Section>
  );
}

function InviteLink({
  robot,
  onRobot,
}: {
  robot: OwnerRobot;
  onRobot: (robot: OwnerRobot) => void;
}) {
  const [busy, setBusy] = useState(false);
  const forList = robot.accessMode === 'ALLOWED_USERS';
  const href = inviteHref(robot);
  const needsCode = (robot.accessMode === 'LINK_ONLY' || forList) && !href;
  const unlisted = robot.visibility === 'UNLISTED' && robot.accessMode === 'OPEN';

  useEffect(() => {
    if (!needsCode) return;
    let active = true;
    api.robots
      .ensureRobotInviteCode(robot.id)
      .then(({ inviteCode }) => active && onRobot({ ...robot, inviteCode }))
      .catch(() => active && pushToast('Could not load the invite link.', 'error'));
    return () => {
      active = false;
    };
    // Only the missing code matters here, not other changes to the robot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsCode, robot.id]);

  if (robot.accessMode !== 'LINK_ONLY' && !forList && !unlisted) {
    return (
      <p className="text-sm text-[var(--muted-foreground)]">Save to get the invite link.</p>
    );
  }
  if (needsCode) return null;

  const renew = async () => {
    if (!window.confirm('Create a new invite link? The old link stops working.')) return;
    setBusy(true);
    try {
      const { inviteCode } = await api.robots.regenerateRobotInviteCode(robot.id);
      onRobot({ ...robot, inviteCode });
    } catch (error) {
      pushToast(readError(error, 'Could not create a new link.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Invite link</p>
      <CopyLine label="invite link" value={new URL(href ?? roomHref(robot), window.location.origin).toString()} />
      {forList ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          Whoever opens it and signs in is added to the list.
        </p>
      ) : null}
      {unlisted ? null : (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void renew()}>
          Create a new link
        </Button>
      )}
    </div>
  );
}

function People({
  robot,
  people,
  onPeople,
  onLetIn,
  onRobot,
}: {
  robot: OwnerRobot;
  people: AllowedUserRecord[];
  onPeople: (people: AllowedUserRecord[]) => void;
  onLetIn: () => void;
  onRobot: (robot: OwnerRobot) => void;
}) {
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!username.trim()) {
      setError('Enter a username.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const added = await api.robots.addAllowedUser(robot.id, username.trim());
      onPeople([...people.filter((person) => person.id !== added.id), added]);
      setUsername('');
    } catch (failure) {
      setError(readError(failure, 'Could not add this person.').message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (person: AllowedUserRecord) => {
    setBusy(true);
    try {
      await api.robots.removeAllowedUser(robot.id, person.id);
      // The server made a new link, because this person knows the old one.
      if (robot.inviteCode?.startsWith('join-')) onRobot({ ...robot, inviteCode: null });
      onPeople(people.filter((entry) => entry.id !== person.id));
    } catch (failure) {
      pushToast(readError(failure, 'Could not remove this person.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Field label="Add a person" error={error}>
        {(props) => (
          <div className="flex gap-2">
            <Input
              {...props}
              placeholder="Username"
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                void add();
              }}
            />
            <Button
              type="button"
              variant="secondary"
              className="h-11"
              disabled={busy}
              onClick={() => void add()}
            >
              Add
            </Button>
          </div>
        )}
      </Field>
      {people.length > 0 ? (
        <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
          {people.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-3 py-1.5 pl-3 pr-1.5 text-sm">
              <span className="min-w-0 truncate">{person.displayName ?? person.username}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={`Remove ${person.username}`}
                onClick={() => void remove(person)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {robot.visibility === 'PRIVATE' ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            {people.length > 0
              ? 'The robot is private. They cannot enter yet.'
              : 'The robot is private. Only you can enter.'}
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={onLetIn}>
            {people.length > 0 ? 'Let them in' : 'Invite by link'}
          </Button>
        </div>
      ) : robot.accessMode === 'ALLOWED_USERS' ? (
        <InviteLink robot={robot} onRobot={onRobot} />
      ) : null}
    </div>
  );
}

function AudienceSelect({
  value,
  offLabel,
  onChange,
  ...props
}: {
  value: Audience;
  offLabel: string | null;
  onChange: (value: Audience) => void;
  id: string;
}) {
  return (
    <Select {...props} value={value} onChange={(event) => onChange(event.target.value as Audience)}>
      <option value="ALL">Everyone</option>
      <option value="AUTHENTICATED">Signed-in users</option>
      {offLabel ? <option value="DISABLED">{offLabel}</option> : null}
    </Select>
  );
}

export function GeneralFields({
  robot,
  form,
  errors,
  onChange,
  people,
  onPeople,
  onLetIn,
  onRobot,
}: FormProps & {
  robot: OwnerRobot;
  people: AllowedUserRecord[];
  onPeople: (people: AllowedUserRecord[]) => void;
  onLetIn: () => void;
  onRobot: (robot: OwnerRobot) => void;
}) {
  return (
    <>
      <Field label="Name" error={errors.name}>
        {(props) => (
          <Input
            {...props}
            maxLength={LIMITS.MAX_ROBOT_NAME_LENGTH}
            value={form.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        )}
      </Field>
      <Field label="Description" error={errors.description}>
        {(props) => (
          <textarea
            {...props}
            rows={3}
            maxLength={LIMITS.MAX_ROBOT_DESCRIPTION_LENGTH}
            className="block w-full rounded-lg border border-[var(--control-border)] bg-[var(--card)] px-3 py-2 text-base sm:text-[15px]"
            value={form.description}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        )}
      </Field>
      <Field label="Who can enter" error={errors.entry}>
        {(props) => (
          <Select
            {...props}
            value={form.entry}
            onChange={(event) => onChange({ entry: event.target.value as EntryChoice })}
          >
            {ENTRY_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {ENTRY_LABELS[choice]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {form.entry === 'PASSWORD' ? (
        <Field
          label="Password"
          error={errors.password}
          hint={robot.accessMode === 'PASSWORD' ? 'Leave empty to keep the current password.' : undefined}
        >
          {(props) => (
            <Input
              {...props}
              type="text"
              autoComplete="off"
              maxLength={64}
              value={form.password}
              onChange={(event) => onChange({ password: event.target.value })}
            />
          )}
        </Field>
      ) : null}
      {form.entry === 'LINK' ? <InviteLink robot={robot} onRobot={onRobot} /> : null}
      {form.entry === 'PEOPLE' ? (
        <People robot={robot} people={people} onPeople={onPeople} onLetIn={onLetIn} onRobot={onRobot} />
      ) : null}
        <Field label="Who can watch" error={errors.watch}>
          {(props) => (
            <AudienceSelect
              {...props}
              value={form.watch}
              offLabel={form.watch === 'DISABLED' ? 'Nobody' : null}
              onChange={(watch) => onChange({ watch })}
            />
          )}
        </Field>
        <Field label="Chat" error={errors.chat}>
          {(props) => (
            <AudienceSelect
              {...props}
              value={form.chat}
              offLabel="Off"
              onChange={(chat) => onChange({ chat })}
            />
          )}
        </Field>
      {form.chat === 'DISABLED' ? null : (
        <Field label="Pause between chat messages" error={errors.chatPause}>
          {(props) => (
            <Select
              {...props}
              value={form.chatPause}
              onChange={(event) => onChange({ chatPause: Number(event.target.value) })}
            >
              {CHAT_PAUSES.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds === 0 ? 'Off' : `${seconds} seconds`}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <Switch
        label="Driving"
        description="When off, visitors can only watch."
        checked={form.driving}
        onChange={(event) => onChange({ driving: event.target.checked })}
      />
      <Field label="Turn length (seconds)" error={errors.turnSeconds}>
        {(props) => (
          <Input
            {...props}
            type="number"
            inputMode="numeric"
            className="max-w-32"
            min={LIMITS.MIN_TURN_TIME_MS / 1000}
            max={LIMITS.MAX_TURN_TIME_MS / 1000}
            value={form.turnSeconds}
            onChange={(event) => onChange({ turnSeconds: event.target.value })}
          />
        )}
      </Field>
    </>
  );
}
