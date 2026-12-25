'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus } from 'lucide-react';
import type { ControlButtonAccess } from '@botparty/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api, type ControlButtonRecord } from '@/lib/api';
import { ownerApi, readError, type OwnerRobot } from '@/lib/api/owner';
import { releaseFeatures } from '@/lib/release-features';
import { pushToast } from '@/lib/toast';
import {
  ACCESS_LABELS,
  controlFromDraft,
  describeControl,
  draftFromControl,
  EMPTY_DRAFT,
  validateDraft,
  withType,
  type ControlDraft,
  type ControlType,
} from './control-draft';
import { Field, Section } from './field';

type TextKey = { [K in keyof ControlDraft]: ControlDraft[K] extends string ? K : never }[keyof ControlDraft];

export function ButtonEditor({
  title,
  start,
  onSave,
  onCancel,
  actions,
}: {
  title: string;
  start: ControlDraft;
  onSave: (draft: ControlDraft) => Promise<string | null>;
  onCancel: () => void;
  actions?: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  // The line that was pressed is gone, so the keyboard goes on from here.
  useEffect(() => form.current?.focus({ preventScroll: true }), []);

  const [draft, setDraft] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (update: Partial<ControlDraft>) => setDraft((current) => ({ ...current, ...update }));

  const text = (label: string, key: TextKey, props?: { type?: string; maxLength?: number; step?: string }) => (
    <Field key={key} label={label}>
      {(field) => (
        <Input
          {...field}
          {...props}
          autoComplete="off"
          value={draft[key]}
          onChange={(event) => change({ [key]: event.target.value })}
        />
      )}
    </Field>
  );
  const number = (label: string, key: TextKey) => text(label, key, { type: 'number', step: 'any' });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problem = validateDraft(draft);
    setError(problem);
    if (problem) return;
    setBusy(true);
    setError(await onSave(draft));
    setBusy(false);
  };

  return (
    <form
      ref={form}
      tabIndex={-1}
      aria-label={title}
      noValidate
      onSubmit={(event) => void save(event)}
      className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--background)] p-4 outline-none"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {text('Text', 'text', { maxLength: 32 })}
        {text('Command', 'command', { maxLength: 64 })}
        <Field label="Type">
          {(field) => (
            <Select
              {...field}
              value={draft.type}
              onChange={(event) => setDraft(withType(draft, event.target.value as ControlType))}
            >
              <option value="button">Button</option>
              <option value="slider">Slider</option>
              <option value="pad">Pad</option>
            </Select>
          )}
        </Field>
        {text('Key', 'key', { maxLength: 8 })}
      </div>

      {draft.type === 'slider' ? (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {number('From', 'from')}
            {number('To', 'to')}
            {number('Start', 'start')}
            {number('Step', 'step')}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Switch
              label="Vertical"
              checked={draft.vertical}
              onChange={(event) => change({ vertical: event.target.checked })}
            />
            <Switch
              label="Return to start when released"
              checked={draft.returnToStart}
              onChange={(event) => change({ returnToStart: event.target.checked })}
            />
          </div>
        </>
      ) : null}
      {draft.type === 'pad' ? (
        <div className="grid grid-cols-3 gap-4">
          {number('Left', 'from')}
          {number('Right', 'to')}
          {number('Start (left/right)', 'start')}
          {number('Down', 'yFrom')}
          {number('Up', 'yTo')}
          {number('Start (up/down)', 'yStart')}
        </div>
      ) : null}

      <details>
        <summary className="cursor-pointer text-sm font-medium">Advanced</summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {number('Pause between presses (seconds)', 'pauseSeconds')}
          <Field label="Who can press">
            {(field) => (
              <Select
                {...field}
                value={draft.access}
                onChange={(event) => change({ access: event.target.value as ControlButtonAccess })}
              >
                {ACCESS_LABELS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Colour">
            {(field) => (
              <div className="flex items-center gap-2">
                <input
                  {...field}
                  type="color"
                  className="h-11 w-14 rounded-lg border border-[var(--border)] bg-[var(--card)] p-1"
                  value={/^#[0-9a-f]{6}$/i.test(draft.colour) ? draft.colour : '#7c3aed'}
                  onChange={(event) => change({ colour: event.target.value })}
                />
                {draft.colour ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => change({ colour: '' })}>
                    Use standard colour
                  </Button>
                ) : (
                  <span className="text-sm text-[var(--muted-foreground)]">Standard</span>
                )}
              </div>
            )}
          </Field>
          {releaseFeatures.paidControls ? number('Credits per press', 'cost') : null}
        </div>
      </details>

      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving...' : 'Save button'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {actions}
      </div>
    </form>
  );
}

const describe = (button: ControlButtonRecord) =>
  `${button.isEnabled === false ? 'Hidden, ' : ''}${describeControl(button)}`;

/** Buttons whose command is already here are left out. */
function CopyButtons({
  robotId,
  others,
  commands,
  onCopied,
  onClose,
}: {
  robotId: string;
  others: ReadonlyArray<Pick<OwnerRobot, 'id' | 'name'>>;
  commands: ReadonlySet<string>;
  onCopied: (buttons: ControlButtonRecord[]) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(others.length === 1 ? (others[0]?.id ?? '') : '');
  const [found, setFound] = useState<ControlButtonRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('select')?.focus(), []);

  useEffect(() => {
    setFound(null);
    setError(null);
    if (!from) return;
    let active = true;
    api.controls
      .getAllControls(from)
      .then((rows) => active && setFound(rows))
      .catch((failure: unknown) => active && setError(readError(failure, 'Could not load the buttons.').message));
    return () => {
      active = false;
    };
  }, [from]);

  const fresh = found?.filter((button) => !commands.has(button.command)).length ?? 0;
  const skipped = (found?.length ?? 0) - fresh;
  const count = (value: number) => `${value} ${value === 1 ? 'button' : 'buttons'}`;
  const preview = !found
    ? null
    : found.length === 0
      ? 'This robot has no buttons.'
      : fresh === 0
        ? 'All of its buttons are already here.'
        : `${count(fresh)} will be added.${skipped > 0 ? ` ${skipped} already here.` : ''}`;

  const copy = async (event: FormEvent) => {
    event.preventDefault();
    if (fresh === 0) return;
    setBusy(true);
    setError(null);
    try {
      onCopied(await ownerApi.copyControls(robotId, from));
      pushToast(`${count(fresh)} copied.`, 'success');
    } catch (failure) {
      setError(readError(failure, 'Could not copy the buttons.').message);
      setBusy(false);
    }
  };

  return (
    <form
      ref={form}
      aria-label="Copy from another robot"
      onSubmit={(event) => void copy(event)}
      className="animate-fade-in space-y-4 rounded-lg border border-[var(--border)] p-4"
    >
      <Field label="Copy buttons from" error={error}>
        {(field) => (
          <Select {...field} value={from} disabled={busy} onChange={(event) => setFrom(event.target.value)}>
            {others.length > 1 ? <option value="">Choose a robot</option> : null}
            {others.map((robot) => (
              <option key={robot.id} value={robot.id}>
                {robot.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <p role="status" className="min-h-5 text-sm text-[var(--muted-foreground)] empty:hidden">
        {preview}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || fresh === 0}>
          {busy ? 'Copying...' : 'Copy'}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function ControlsTab({
  robotId,
  others = [],
}: {
  robotId: string;
  others?: ReadonlyArray<Pick<OwnerRobot, 'id' | 'name'>>;
}) {
  const [buttons, setButtons] = useState<ControlButtonRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focusNext = useRef<string[]>([]);

  // Moving a line or closing its editor takes the pressed button away or switches it off for a moment.
  useEffect(() => {
    if (busy) return;
    for (const id of focusNext.current.splice(0)) {
      const target = document.getElementById(id);
      if (target instanceof HTMLButtonElement && !target.disabled) {
        target.focus();
        return;
      }
    }
  }, [busy, editing]);

  useEffect(() => {
    let active = true;
    api.controls
      .getAllControls(robotId)
      .then((rows) => active && setButtons([...rows].sort((a, b) => a.position - b.position)))
      .catch((error: unknown) => active && setLoadError(readError(error, 'Could not load the buttons.').message));
    return () => {
      active = false;
    };
  }, [robotId]);

  if (loadError) {
    return (
      <Section title="Buttons">
        <p role="alert" className="text-sm">{loadError}</p>
      </Section>
    );
  }
  if (!buttons) {
    return (
      <Section title="Buttons">
        <p className="animate-late text-sm text-[var(--muted-foreground)]">Loading...</p>
      </Section>
    );
  }

  const close = (id: string) => {
    focusNext.current = [`edit-${id}`];
    setEditing(null);
  };

  const closeCopy = () => {
    focusNext.current = ['copy-buttons'];
    setEditing(null);
  };

  const keyTaken = (draft: ControlDraft, ownId?: string) => {
    const key = draft.key.trim().toLowerCase();
    const other = buttons.find((entry) => entry.id !== ownId && key && entry.hotKey?.toLowerCase() === key);
    return other ? `The key ${key.toUpperCase()} is already used by ${other.label}.` : null;
  };

  const create = async (draft: ControlDraft) => {
    const taken = keyTaken(draft);
    if (taken) return taken;
    try {
      const colour = draft.colour ? { color: draft.colour } : {};
      const created = await api.controls.createControl(robotId, { ...controlFromDraft(draft), ...colour });
      setButtons([...buttons, created]);
      setEditing(null);
      return null;
    } catch (error) {
      return readError(error, 'Could not save the button.').message;
    }
  };

  const update = async (id: string, draft: ControlDraft) => {
    const taken = keyTaken(draft, id);
    if (taken) return taken;
    try {
      const updated = await api.controls.updateControl(id, {
        ...controlFromDraft(draft),
        color: draft.colour || null,
      });
      setButtons(buttons.map((button) => (button.id === id ? updated : button)));
      close(id);
      return null;
    } catch (error) {
      return readError(error, 'Could not save the button.').message;
    }
  };

  const change = async (next: ControlButtonRecord[], task: () => Promise<unknown>) => {
    const before = buttons;
    setBusy(true);
    setButtons(next);
    try {
      await task();
    } catch (error) {
      setButtons(before);
      pushToast(readError(error, 'Could not change the buttons.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...buttons];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(index + by, 0, moved);
    const arrows = [`up-${moved.id}`, `down-${moved.id}`];
    focusNext.current = by === -1 ? arrows : arrows.reverse();
    void change(next, () =>
      api.controls.reorderControls(robotId, next.map(({ id }, position) => ({ id, position }))),
    );
  };

  const remove = (button: ControlButtonRecord) => {
    if (!window.confirm(`Delete the button ${button.label}?`)) return;
    setEditing(null);
    void change(
      buttons.filter((entry) => entry.id !== button.id),
      () => api.controls.deleteControl(button.id),
    );
  };

  const show = (button: ControlButtonRecord) =>
    void change(
      buttons.map((entry) => (entry.id === button.id ? { ...entry, isEnabled: true } : entry)),
      () => api.controls.updateControl(button.id, { isEnabled: true }),
    );

  return (
    <Section title="Buttons">
      {buttons.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">No buttons yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {buttons.map((button, index) =>
            editing === button.id ? (
              <li key={button.id} className="py-3">
                <ButtonEditor
                  title={`Edit ${button.label}`}
                  start={draftFromControl(button)}
                  onSave={(draft) => update(button.id, draft)}
                  onCancel={() => close(button.id)}
                  actions={
                    <>
                      {button.isEnabled === false ? (
                        <Button type="button" variant="secondary" disabled={busy} onClick={() => show(button)}>
                          Show in the room
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="destructive"
                        className="ml-auto"
                        disabled={busy}
                        onClick={() => remove(button)}
                      >
                        Delete
                      </Button>
                    </>
                  }
                />
              </li>
            ) : (
              <li key={button.id} className="flex items-center">
                <button
                  id={`edit-${button.id}`}
                  type="button"
                  className="flex min-w-0 flex-1 items-baseline gap-2 rounded-lg px-1 py-2.5 text-left hover:bg-[var(--muted)]"
                  aria-label={`Edit ${button.label}, ${describe(button)}`}
                  onClick={() => setEditing(button.id)}
                >
                  <span className="max-w-[65%] shrink-0 truncate text-[15px] font-semibold">
                    {button.label}
                  </span>
                  <span className="min-w-0 truncate text-sm text-[var(--muted-foreground)]">
                    {describe(button)}
                    <span className="max-sm:hidden"> · {button.command}</span>
                  </span>
                </button>
                {([-1, 1] as const).map((by) => {
                  const Arrow = by === -1 ? ArrowUp : ArrowDown;
                  return (
                    <Button
                      key={by}
                      id={`${by === -1 ? 'up' : 'down'}-${button.id}`}
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${button.label} ${by === -1 ? 'up' : 'down'}`}
                      disabled={busy || !buttons[index + by]}
                      onClick={() => move(index, by)}
                    >
                      <Arrow className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  );
                })}
              </li>
            ),
          )}
        </ul>
      )}
      {editing === 'new' ? (
        <ButtonEditor title="New button" start={EMPTY_DRAFT} onSave={create} onCancel={() => setEditing(null)} />
      ) : editing === 'copy' ? (
        <CopyButtons
          robotId={robotId}
          others={others}
          commands={new Set(buttons.map((button) => button.command))}
          onCopied={(next) => {
            setButtons([...next].sort((a, b) => a.position - b.position));
            closeCopy();
          }}
          onClose={closeCopy}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" />
            Add button
          </Button>
          {others.length > 0 ? (
            <Button id="copy-buttons" type="button" variant="ghost" onClick={() => setEditing('copy')}>
              <Copy className="h-4 w-4" />
              Copy from another robot
            </Button>
          ) : null}
        </div>
      )}
    </Section>
  );
}
