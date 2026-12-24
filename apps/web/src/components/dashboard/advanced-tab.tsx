'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { api, type RobotCameraIngress, type RobotWebhookRecord } from '@/lib/api';
import {
  INSTALL_COMMAND,
  ownerApi,
  readError,
  type OwnerActionType,
  type OwnerRobot,
  type OwnerTelemetry,
} from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';
import { NewCodeButton } from './connect-robot';
import { CopyLine } from './copy-line';
import { Field, Section } from './field';
import type { FormProps } from './general-tab';
import { isLive, type RobotForm } from './robot-form';

const showError = (error: unknown, fallback: string) =>
  pushToast(readError(error, fallback).message, 'error', 3200);

export function AdvancedFields({ form, errors, onChange }: FormProps) {
  return (
    <>
      <Field label="Web address" error={errors.slug}>
        {(props) => (
          <Input
            {...props}
            autoCapitalize="none"
            spellCheck={false}
            value={form.slug}
            onChange={(event) => onChange({ slug: event.target.value })}
          />
        )}
      </Field>
      <Field label="Tags" error={errors.tags} hint="Separate with commas.">
        {(props) => (
          <Input
            {...props}
            value={form.tags}
            onChange={(event) => onChange({ tags: event.target.value })}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Who drives next" error={errors.queueMode}>
          {(props) => (
            <Select
              {...props}
              value={form.queueMode}
              onChange={(event) =>
                onChange({ queueMode: event.target.value as RobotForm['queueMode'] })
              }
            >
              <option value="FIRST_COME">First come, first served</option>
              <option value="VOTING">Waiting people vote</option>
              <option value="DISABLED">No turns</option>
            </Select>
          )}
        </Field>
        <Field label="Video quality" error={errors.quality}>
          {(props) => (
            <Select
              {...props}
              value={form.quality}
              onChange={(event) => onChange({ quality: event.target.value as RobotForm['quality'] })}
            >
              <option value="LOW">Low</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High</option>
            </Select>
          )}
        </Field>
      </div>
    </>
  );
}

export function newCameraId(label: string, taken: ReadonlyArray<string | null>) {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'camera';
  let id = base;
  for (let count = 2; taken.includes(id); count += 1) id = `${base}-${count}`;
  return id;
}

function ExtraCameras({ robot }: { robot: OwnerRobot }) {
  const [cameras, setCameras] = useState<RobotCameraIngress[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [label, setLabel] = useState('');
  const [compatible, setCompatible] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.robots
      .getRobotIngressCameras(robot.id)
      .then((rows) => active && setCameras(rows))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [robot.id]);

  const known = robot.metadata?.stream?.cameras ?? [];
  const nameOf = (camera: RobotCameraIngress) => {
    const id = camera.cameraId ?? '';
    return labels[id] ?? known.find((entry) => entry.id === id)?.label ?? (id || 'Camera');
  };

  const add = async () => {
    const name = label.trim();
    if (!name) {
      pushToast('Enter a name for the camera.', 'error');
      return;
    }
    setBusy(true);
    try {
      const cameraId = newCameraId(name, [
        'front',
        ...known.map((camera) => camera.id),
        ...cameras.map((camera) => camera.cameraId),
      ]);
      const created = await api.robots.createRobotIngressCamera(robot.id, {
        cameraId,
        label: name,
        compatibilityMode: compatible,
      });
      setCameras((current) => [
        ...current.filter((camera) => camera.ingressId !== created.ingressId),
        created,
      ]);
      setLabels((current) => ({ ...current, [cameraId]: name }));
      setLabel('');
      setCompatible(false);
    } catch (error) {
      showError(error, 'Could not add the camera.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (camera: RobotCameraIngress) => {
    if (!window.confirm(`Delete the camera ${nameOf(camera)}?`)) return;
    setBusy(true);
    try {
      await api.robots.deleteRobotIngressCamera(robot.id, camera.ingressId);
      setCameras((current) => current.filter((entry) => entry.ingressId !== camera.ingressId));
    } catch (error) {
      showError(error, 'Could not delete the camera.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Extra camera" hint="Add a second view from OBS.">
      {cameras.map((camera) => (
        <div key={camera.ingressId} className="space-y-2">
          <div className="flex items-center gap-3">
            <span className="min-w-0 truncate text-sm font-semibold">{nameOf(camera)}</span>
            {camera.isLive ? <Badge tone="success">Live</Badge> : null}
            {camera.cameraId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto"
                disabled={busy}
                aria-label={`Delete camera ${nameOf(camera)}`}
                onClick={() => void remove(camera)}
              >
                Delete
              </Button>
            ) : null}
          </div>
          <CopyLine label={`OBS server for ${nameOf(camera)}`} value={camera.endpointUrl} />
        </div>
      ))}
      <Field label="Camera name">
        {(props) => (
          <Input
            {...props}
            maxLength={64}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--primary)]"
          checked={compatible}
          onChange={(event) => setCompatible(event.target.checked)}
        />
        Compatibility mode (try this if OBS cannot connect)
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void add()}>
          Add camera
        </Button>
        <Link href="/docs#obs" className="text-sm underline">
          OBS settings
        </Link>
      </div>
    </Section>
  );
}

function Embed({ robot }: { robot: OwnerRobot }) {
  const src = new URL(
    `/embed/${robot.owner.username}/${robot.slug}`,
    window.location.origin,
  ).toString();
  const title = robot.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const code = `<iframe src="${src}" title="${title} on BotParty" loading="lazy" allow="autoplay; fullscreen" style="border:0;width:100%;aspect-ratio:16/9"></iframe>`;
  const visible = robot.visibility !== 'PRIVATE' && robot.metadata?.access?.video === 'ALL';
  return (
    <Section title="Embed" hint="Put the video on another website.">
      <CopyLine label="embed code" value={code} />
      {visible ? null : (
        <p className="text-sm text-[var(--muted-foreground)]">
          Visitors see the video only if the robot is public and everyone can watch.
        </p>
      )}
    </Section>
  );
}

const WEBHOOK_EVENTS = [
  { id: 'robot.online', label: 'Robot goes online' },
  { id: 'robot.offline', label: 'Robot goes offline' },
  { id: 'session.started', label: 'Someone starts driving' },
  { id: 'session.ended', label: 'Someone stops driving' },
] as const;

function Webhooks({ robotId }: { robotId: string }) {
  const [webhooks, setWebhooks] = useState<Array<Pick<RobotWebhookRecord, 'id' | 'url'>>>([]);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(WEBHOOK_EVENTS.map((event) => event.id));
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.robots
      .listRobotWebhooks(robotId)
      .then((rows) => active && setWebhooks(rows))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [robotId]);

  const add = async () => {
    if (!url.trim()) return setError('Enter the address.');
    if (events.length === 0) return setError('Choose at least one event.');
    setBusy(true);
    setError(null);
    try {
      const created = await ownerApi.createWebhook(robotId, { url: url.trim(), events });
      setWebhooks((current) => [created, ...current]);
      setSecret(created.secret);
      setUrl('');
    } catch (failure) {
      setError(readError(failure, 'Could not add the webhook.').message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (webhook: Pick<RobotWebhookRecord, 'id' | 'url'>) => {
    if (!window.confirm(`Delete the webhook ${webhook.url}?`)) return;
    setBusy(true);
    try {
      await api.robots.deleteRobotWebhook(robotId, webhook.id);
      setWebhooks((current) => current.filter((entry) => entry.id !== webhook.id));
      setSecret(null);
    } catch (failure) {
      showError(failure, 'Could not delete the webhook.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Webhook" hint="Tell another service what the robot is doing.">
      {webhooks.map((webhook) => (
        <div key={webhook.id} className="flex items-center gap-3 text-sm">
          <span className="min-w-0 flex-1 break-all">{webhook.url}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={`Delete webhook ${webhook.url}`}
            onClick={() => void remove(webhook)}
          >
            Delete
          </Button>
        </div>
      ))}
      {secret ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">Secret</p>
          <CopyLine label="webhook secret" value={secret} />
          <p className="text-xs text-[var(--muted-foreground)]">This secret is shown only once.</p>
        </div>
      ) : null}
      <Field label="Webhook address" error={error}>
        {(props) => (
          <Input
            {...props}
            type="url"
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        )}
      </Field>
      <fieldset className="grid gap-2 text-sm sm:grid-cols-2">
        <legend className="mb-2 font-medium">Send when</legend>
        {WEBHOOK_EVENTS.map((event) => (
          <label key={event.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--primary)]"
              checked={events.includes(event.id)}
              onChange={() =>
                setEvents((current) =>
                  current.includes(event.id)
                    ? current.filter((entry) => entry !== event.id)
                    : [...current, event.id],
                )
              }
            />
            {event.label}
          </label>
        ))}
      </fieldset>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void add()}>
        Add webhook
      </Button>
    </Section>
  );
}

const LOG_SECONDS = 120;

const RESTARTS: ReadonlyArray<{ type: OwnerActionType; label: string; done: string }> = [
  { type: 'restart_video', label: 'Restart video', done: 'Restarting the video.' },
  { type: 'restart_control', label: 'Restart controls', done: 'Restarting the controls.' },
  { type: 'restart_chat', label: 'Restart chat', done: 'Restarting the chat.' },
  { type: 'reset_safety', label: 'Reset emergency stop', done: 'Resetting the emergency stop.' },
];

export async function sendAction(robotId: string, type: OwnerActionType, done: string, seconds?: number) {
  try {
    const result = await ownerApi.runAction(robotId, type, seconds);
    pushToast(result.alreadyQueued ? 'Already sent. The robot has not answered yet.' : done, 'success');
    return true;
  } catch (error) {
    showError(error, 'The robot could not be reached.');
    return false;
  }
}

function RestartAndLogs({ robot, telemetry }: { robot: OwnerRobot; telemetry: OwnerTelemetry | null }) {
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<Array<{ ts: number; line: string }> | null>(null);
  const live = isLive(robot);

  useVisibilityPolling(
    async () => {
      const result = await api.robots.getRobotLogs(robot.id);
      setLogs(result.logs.slice(-150));
    },
    { enabled: logs !== null, intervalMs: 5_000 },
  );

  const run = async (type: OwnerActionType, done: string, seconds?: number) => {
    setBusy(true);
    const sent = await sendAction(robot.id, type, done, seconds);
    if (sent && type === 'set_log_stream') setLogs([]);
    setBusy(false);
  };

  return (
    <Section title="Restart and logs" {...(live ? {} : { hint: 'Available when the robot is online.' })}>
      <div className="flex flex-wrap gap-2">
        {RESTARTS.map((action) => (
          <Button
            key={action.type}
            type="button"
            variant="secondary"
            disabled={busy || !live}
            onClick={() => void run(action.type, action.done)}
          >
            {action.label}
          </Button>
        ))}
        <Button
          type="button"
          variant="secondary"
          disabled={busy || !live}
          onClick={() => void run('set_log_stream', 'Showing logs for 2 minutes.', LOG_SECONDS)}
        >
          Show logs
        </Button>
      </div>
      {logs ? (
        <div
          tabIndex={0}
          role="log"
          aria-label="Robot logs"
          className="max-h-64 overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-200"
        >
          {logs.length === 0
            ? 'Waiting for logs...'
            : logs.map((row, index) => (
                <p key={`${row.ts}-${index}`}>
                  {new Date(row.ts).toLocaleTimeString()} {row.line}
                </p>
              ))}
        </div>
      ) : null}
      <div className="space-y-2 pt-2">
        <p className="text-sm">
          To update the robot, run this on it
          {telemetry?.clientVersion ? ` (installed: ${telemetry.clientVersion})` : ''}:
        </p>
        <CopyLine label="update command" value={INSTALL_COMMAND} />
      </div>
    </Section>
  );
}

function NewCode({
  robot,
  code,
  onCode,
}: {
  robot: OwnerRobot;
  code: string | null;
  onCode: (code: string) => void;
}) {
  return (
    <Section title="New connection code" hint="For a new device, or if someone else saw the old code.">
      {code ? (
        <>
          <CopyLine label="code" value={code} />
          <p className="text-xs text-[var(--muted-foreground)]">This code is shown only once.</p>
          <p className="text-sm">Enter it on the robot:</p>
          <CopyLine label="setup command" value="sudo botparty-robot setup" />
        </>
      ) : (
        <NewCodeButton robot={robot} onCode={onCode} />
      )}
    </Section>
  );
}

function DeleteRobot({ robot, onDeleted }: { robot: OwnerRobot; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!window.confirm(`Delete ${robot.name}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api.robots.deleteRobot(robot.id);
      pushToast(`${robot.name} was deleted.`, 'success');
      onDeleted();
    } catch (error) {
      showError(error, 'Could not delete the robot.');
      setBusy(false);
    }
  };

  return (
    <Section title="Delete robot">
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
        {busy ? 'Deleting...' : 'Delete robot'}
      </Button>
    </Section>
  );
}

export function AdvancedTools({
  robot,
  telemetry,
  code,
  onCode,
  onDeleted,
}: {
  robot: OwnerRobot;
  telemetry: OwnerTelemetry | null;
  code: string | null;
  onCode: (code: string) => void;
  onDeleted: () => void;
}) {
  return (
    <>
      <ExtraCameras robot={robot} />
      <Embed robot={robot} />
      <Webhooks robotId={robot.id} />
      <RestartAndLogs robot={robot} telemetry={telemetry} />
      <NewCode robot={robot} code={code} onCode={onCode} />
      <DeleteRobot robot={robot} onDeleted={onDeleted} />
    </>
  );
}
