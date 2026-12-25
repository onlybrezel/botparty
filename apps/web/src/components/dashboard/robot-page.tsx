'use client';

import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { OctagonAlert, TriangleAlert } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { fadeAway } from '@/lib/fade-away';
import { tabClass } from '@/components/ui/selected';
import { api, type AllowedUserRecord } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot, type OwnerTelemetry, type RobotUpdate } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { ActivityTab } from './activity-tab';
import { AdvancedFields, AdvancedTools, sendAction } from './advanced-tab';
import { useCloseRoom } from './close-room';
import { ConnectRobot, OfflineRobot } from './connect-robot';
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
  publishedText,
  roomHref,
  updateFromForm,
  validateForm,
  type FormErrors,
  type RobotForm,
} from './robot-form';
import { RobotStatusBadge } from './robot-list';
import { VideoFields } from './video-fields';

const TABS = ['General', 'Activity', 'Controls', 'Advanced'] as const;
type Tab = (typeof TABS)[number];

export function RobotPage({
  robot,
  others,
  code,
  onCode,
  onRobot,
  onDeleted,
}: {
  robot: OwnerRobot;
  /** The other robots of this owner. */
  others: OwnerRobot[];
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

  const closing = useCloseRoom(robot, (updated) => {
    onRobot(updated);
    change({ entry: entryChoice(updated) });
    pushToast(publishedText(updated), 'success', 3500);
    void api.robots.getAllowedUsers(robot.id).then(setPeople, () => undefined);
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problems = validateForm(form, robot);
    showErrors(problems);
    if (Object.keys(problems).length > 0) return;

    const update = updateFromForm(form, robot, people.length);
    const store = () => void send(update, formFromRobot);
    // Everything else about the robot may change while people are in the room.
    const forList = update.accessMode === 'ALLOWED_USERS' && robot.accessMode !== 'ALLOWED_USERS';
    const closes = !isPrivate && (update.visibility === 'PRIVATE' || forList);
    if (live && closes) await closing.closeRoom(store, forList);
    else store();
  };

  const changed = JSON.stringify(form) !== JSON.stringify(formFromRobot(robot));
  const discard = () => {
    setForm(formFromRobot(robot));
    setErrors({});
    setFailure(null);
  };

  const togglePublic = () =>
    void publish(isPrivate).then((updated) => updated && change({ entry: entryChoice(updated) }));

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
        <h1 className="min-w-0 break-words text-[22px] font-bold leading-tight">{robot.name}</h1>
        <RobotStatusBadge robot={robot} />
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Link href={roomHref(robot)} className={buttonVariants({ variant: isPrivate ? 'secondary' : 'default', className: 'touch-target' })}>
            Open room
          </Link>
          <Button
            type="button"
            variant={isPrivate ? 'default' : 'secondary'}
            disabled={publishing || closing.busy}
            onClick={() => (live && !isPrivate ? void closing.closeRoom(togglePublic) : togglePublic())}
          >
            {isPrivate ? 'Make public' : 'Make private'}
          </Button>
        </div>
      </header>
      {closing.dialog}

      {live && telemetry?.emergencyStopped && tab !== 'Activity' ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-red-600/40 bg-red-500/10 p-4"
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

      {live && telemetry?.motorProblem ? (
        <div role="status" className="flex gap-3 rounded-lg border border-amber-600/40 bg-amber-500/10 p-4">
          <TriangleAlert className="h-5 w-5 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">The motors do not work.</p>
            <p className="break-words">{telemetry.motorProblem}</p>
          </div>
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
      ) : robot.status === 'OFFLINE' && robot.lastOnlineAt && !code ? (
        <Section title="Offline">
          <OfflineRobot lastOnlineAt={robot.lastOnlineAt} />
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
        className="sticky top-14 z-10 flex gap-6 border-b lg:top-[60px] border-[var(--border)] bg-[var(--background)]"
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
            className={tabClass(tab === name)}
          >
            {name}
          </button>
        ))}
      </div>

      <div key={tab} id="robot-tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className={tab === 'General' ? 'grid animate-fade-in gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_20.5rem]' : 'max-w-3xl animate-fade-in space-y-8'}>
        {tab === 'Controls' ? (
          <ControlsTab robotId={robot.id} others={others} />
        ) : tab === 'Activity' ? (
          <ActivityTab robot={robot} />
        ) : (
          <form
            noValidate
            onSubmit={(event) => void save(event)}
            className="min-w-0"
          >
            <div className="form-rows">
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
              <>
                <AdvancedFields form={form} errors={errors} onChange={change} />
                <VideoFields
                  form={form}
                  errors={errors}
                  onChange={change}
                  telemetry={live ? telemetry : null}
                />
              </>
            )}
            </div>
            {failure ? (
              <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
                {failure}
              </p>
            ) : null}
            {changed ? (
              <div ref={fadeAway} className="animate-slide-up safe-bottom sticky z-10 mt-4 flex items-center justify-end gap-2 rounded-[10px] bg-[var(--muted)] py-2.5 pl-4 pr-2.5">
                <p className="mr-auto text-[15px]">You have unsaved changes.</p>
                <Button type="button" variant="ghost" disabled={saving} onClick={discard}>
                  Discard
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? 'Saving...' : 'Save'}
                </Button>
              </div>
            ) : null}
          </form>
        )}
        {tab === 'General' ? (
          <div>
            <Picture robot={robot} onRobot={onRobot} />
          </div>
        ) : null}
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
