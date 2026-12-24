'use client';

import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { OctagonAlert } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { api, type AllowedUserRecord } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot, type OwnerTelemetry, type RobotUpdate } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { AdvancedFields, AdvancedTools, sendAction } from './advanced-tab';
import { ConnectRobot } from './connect-robot';
import { ControlsTab } from './controls-tab';
import { Section } from './field';
import { GeneralFields, Picture } from './general-tab';
import { GoLiveChecklist, usePublish } from './go-live';
import {
  ADVANCED_FIELDS,
  entryChoice,
  formFieldFromApi,
  formFromRobot,
  isLive,
  missingStepsText,
  roomHref,
  updateFromForm,
  validateForm,
  type FormErrors,
  type RobotForm,
} from './robot-form';
import { RobotStatusBadge } from './robot-list';

const TABS = ['General', 'Controls', 'Advanced'] as const;
type Tab = (typeof TABS)[number];

export function RobotPage({
  robot,
  code,
  onCode,
  onRobot,
  onDeleted,
}: {
  robot: OwnerRobot;
  code: string | null;
  onCode: (code: string) => void;
  onRobot: (robot: OwnerRobot) => void;
  onDeleted: () => void;
}) {
  const [tab, setTab] = useState<Tab>('General');
  const [form, setForm] = useState(() => formFromRobot(robot));
  const [errors, setErrors] = useState<FormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [people, setPeople] = useState<AllowedUserRecord[]>([]);
  const [telemetry, setTelemetry] = useState<OwnerTelemetry | null>(null);
  const { busy: publishing, missing, setMissing, publish } = usePublish(robot, onRobot);
  const isPrivate = robot.visibility === 'PRIVATE';
  const live = isLive(robot);

  useEffect(() => {
    let active = true;
    api.robots
      .getAllowedUsers(robot.id)
      .then((rows) => active && setPeople(rows))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [robot.id]);

  useVisibilityPolling(
    async () => setTelemetry((await ownerApi.getTelemetry(robot.id)).latest),
    { enabled: live, intervalMs: 5_000 },
  );

  const change = (update: Partial<RobotForm>) => {
    setForm((current) => ({ ...current, ...update }));
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(update) as Array<keyof RobotForm>) delete next[field];
      return next;
    });
  };

  const showErrors = (next: FormErrors) => {
    setErrors(next);
    const fields = Object.keys(next) as Array<keyof RobotForm>;
    if (fields.length > 0) {
      setTab(fields.every((field) => ADVANCED_FIELDS.includes(field)) ? 'Advanced' : 'General');
    }
  };

  const send = async (update: RobotUpdate, next: (updated: OwnerRobot) => RobotForm) => {
    setSaving(true);
    setFailure(null);
    setMissing(null);
    try {
      const updated = await ownerApi.updateRobot(robot.id, update);
      onRobot(updated);
      setForm(next(updated));
      pushToast('Saved.', 'success');
      return true;
    } catch (error) {
      const failed = readError(error, 'Could not save.');
      const field = formFieldFromApi(failed.field);
      if (failed.missingSteps) showErrors({ entry: missingStepsText(failed.missingSteps) });
      else if (field) showErrors({ [field]: failed.message });
      else setFailure(failed.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problems = validateForm(form, robot);
    showErrors(problems);
    if (Object.keys(problems).length > 0) return;

    const qualityChanged = form.quality !== formFromRobot(robot).quality;
    const saved = await send(updateFromForm(form, robot, people.length), formFromRobot);
    if (saved && qualityChanged && live) {
      await sendAction(robot.id, 'restart_video', 'Restarting the video with the new quality.');
    }
  };

  const letIn = () =>
    send(
      {
        ...updateFromForm(formFromRobot(robot), robot, people.length),
        visibility: 'UNLISTED',
        accessMode: 'ALLOWED_USERS',
      },
      (updated) => ({ ...form, entry: entryChoice(updated) }),
    );

  const switchTab = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length] ?? 'General';
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="min-w-0 break-words text-2xl font-black sm:text-3xl">{robot.name}</h1>
        <RobotStatusBadge robot={robot} />
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Link href={roomHref(robot)} className={buttonVariants({ variant: 'secondary', className: 'touch-target' })}>
            Open room
          </Link>
          <Button
            type="button"
            variant={isPrivate ? 'default' : 'secondary'}
            disabled={publishing}
            onClick={() =>
              void publish(isPrivate).then(
                (updated) => updated && change({ entry: entryChoice(updated) }),
              )
            }
          >
            {isPrivate ? 'Make public' : 'Make private'}
          </Button>
        </div>
      </header>

      {live && telemetry?.emergencyStopped ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-red-600/40 bg-red-500/10 p-4"
        >
          <OctagonAlert className="h-5 w-5 text-red-700 dark:text-red-300" aria-hidden="true" />
          <p className="flex-1 text-sm font-semibold">Emergency stop is active.</p>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void sendAction(robot.id, 'reset_safety', 'Driving is allowed again.')}
          >
            Allow driving again
          </Button>
        </div>
      ) : null}

      {robot.takenOffline ? (
        <Section title="Taken offline by staff">
          <p className="text-sm">
            Nobody can see or drive this robot until staff allow it again.{' '}
            <Link href="/imprint" className="underline">
              Contact us
            </Link>
          </p>
        </Section>
      ) : robot.goLive?.connected === false && !live ? (
        <Section title="Connect it">
          <ConnectRobot robot={robot} code={code} onCode={onCode} />
        </Section>
      ) : (isPrivate && robot.goLive) || missing ? (
        <Section title="Before you make it public">
          <GoLiveChecklist robot={robot} missing={missing} onRobot={onRobot} />
        </Section>
      ) : null}

      <div
        role="tablist"
        aria-label="Robot settings"
        className="sticky top-16 z-10 flex gap-1 border-b border-[var(--border)] bg-[var(--background)]"
        onKeyDown={switchTab}
      >
        {TABS.map((name) => (
          <button
            key={name}
            id={`tab-${name}`}
            type="button"
            role="tab"
            aria-selected={tab === name}
            aria-controls="robot-tab-panel"
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
            className={`flex-1 border-b-2 px-2 py-3 text-sm font-semibold transition-colors sm:flex-none sm:px-4 ${
              tab === name
                ? 'border-[var(--primary)] text-[var(--foreground)]'
                : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      <div id="robot-tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="max-w-3xl space-y-4">
        {tab === 'Controls' ? (
          <ControlsTab robotId={robot.id} />
        ) : (
          <form
            noValidate
            onSubmit={(event) => void save(event)}
            className="space-y-5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5"
          >
            {tab === 'General' ? (
              <GeneralFields
                robot={robot}
                form={form}
                errors={errors}
                onChange={change}
                people={people}
                onPeople={setPeople}
                onLetIn={() => void letIn()}
                onRobot={onRobot}
              />
            ) : (
              <AdvancedFields form={form} errors={errors} onChange={change} />
            )}
            {failure ? (
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {failure}
              </p>
            ) : null}
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </form>
        )}
        {tab === 'General' ? <Picture robot={robot} onRobot={onRobot} /> : null}
        {tab === 'Advanced' ? (
          <AdvancedTools
            robot={robot}
            telemetry={telemetry}
            code={code}
            onCode={onCode}
            onDeleted={onDeleted}
          />
        ) : null}
      </div>
    </div>
  );
}
