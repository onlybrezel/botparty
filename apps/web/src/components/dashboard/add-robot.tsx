'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { LIMITS } from '@botparty/shared/constants';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ownerApi, readError, type OwnerRobot } from '@/lib/api/owner';
import { ConnectRobot } from './connect-robot';
import { Field, Section } from './field';
import { GoLiveChecklist, usePublish } from './go-live';
import { isLive, roomHref } from './robot-form';

export function NameRobot({ onCreated }: { onCreated: (robot: OwnerRobot) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Enter a name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(await ownerApi.createRobot(name.trim()));
    } catch (failure) {
      setError(readError(failure, 'Could not create the robot.').message);
      setBusy(false);
    }
  };

  return (
    <Section title="Name your robot">
      <form onSubmit={(event) => void create(event)} className="max-w-md space-y-4">
        <Field label="Name" error={error}>
          {(props) => (
            <Input
              {...props}
              autoFocus
              autoComplete="off"
              maxLength={LIMITS.MAX_ROBOT_NAME_LENGTH}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating...' : 'Create robot'}
        </Button>
      </form>
    </Section>
  );
}

export function StartRobot({
  robot,
  code,
  onCode,
  onRobot,
  onDone,
}: {
  robot: OwnerRobot;
  code: string | null;
  onCode: (code: string) => void;
  onRobot: (robot: OwnerRobot) => void;
  onDone: () => void;
}) {
  const { busy, missing, publish } = usePublish(robot, onRobot);

  if (!isLive(robot)) {
    return (
      <Section title="Connect it">
        <ConnectRobot robot={robot} code={code} onCode={onCode} />
        <Button type="button" variant="secondary" onClick={onDone}>
          Settings
        </Button>
      </Section>
    );
  }

  return (
    <Section title={`${robot.name} is online`}>
      <GoLiveChecklist robot={robot} missing={missing} onRobot={onRobot} />
      <div className="flex flex-wrap gap-2">
        <Link href={roomHref(robot)} className={buttonVariants({ variant: 'secondary', className: 'touch-target' })}>
          Open room
        </Link>
        <Button
          type="button"
          disabled={busy}
          onClick={() => void publish(true).then((updated) => updated && onDone())}
        >
          {busy ? 'Making public...' : 'Make public'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Settings
        </Button>
      </div>
    </Section>
  );
}
