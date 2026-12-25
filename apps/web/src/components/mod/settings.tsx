'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { SiteSettings } from '@botparty/shared';
import { Section } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { formatTime, ListState, type Loaded } from './common';

const NOTICE_LENGTH = 200;
const MAX_WORDS = 200;
const FOR: ReadonlyArray<{ value: string; label: string; ms: number | null }> = [
  { value: 'hour', label: 'For 1 hour', ms: 3_600_000 },
  { value: 'day', label: 'For 1 day', ms: 86_400_000 },
  { value: 'week', label: 'For 7 days', ms: 7 * 86_400_000 },
  { value: 'open', label: 'Until I remove it', ms: null },
];

type Draft = Omit<SiteSettings, 'notice'> & { text: string; showFor: string };

const toDraft = ({ notice, ...rest }: SiteSettings): Draft => ({
  ...rest,
  text: notice?.text ?? '',
  showFor: notice?.until ? 'keep' : 'open',
});

function Words({ words, onChange }: { words: string[]; onChange: (words: string[]) => void }) {
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const next = word.trim().toLowerCase();
    if (!next) return;
    if (next.length < 2 || next.length > 40) return setError('A word needs 2 to 40 characters.');
    if (words.includes(next)) return setError(`"${next}" is already on the list.`);
    if (words.length >= MAX_WORDS) return setError(`No more than ${MAX_WORDS} words. Remove one first.`);
    onChange([...words, next].sort((a, b) => a.localeCompare(b)));
    setWord('');
    setError(null);
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="blocked-word">Blocked words</Label>
      <p className="text-sm text-[var(--muted-foreground)]">
        In addition to the usual insults, which are always blocked in the chat.
      </p>
      <div className="flex max-w-md gap-2">
        <Input
          id="blocked-word"
          placeholder="Add a word"
          autoComplete="off"
          value={word}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'blocked-word-error' : undefined}
          onChange={(event) => {
            setWord(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            add();
          }}
        />
        <Button type="button" variant="secondary" className="h-11" onClick={add}>
          Add
        </Button>
      </div>
      {error ? (
        <p id="blocked-word-error" role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {words.length > 0 ? (
        <ul aria-label="Blocked words" className="flex flex-wrap gap-2 pt-1">
          {words.map((entry) => (
            <li
              key={entry}
              className="flex max-w-full items-center rounded-lg bg-[var(--muted)] pl-3 text-[15px]"
            >
              <span className="min-w-0 truncate">{entry}</span>
              <button
                type="button"
                aria-label={`Remove ${entry}`}
                className="inline-flex w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                onClick={() => onChange(words.filter((other) => other !== entry))}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SettingsForm({ saved, onSaved }: { saved: SiteSettings; onSaved: (settings: SiteSettings) => void }) {
  const [draft, setDraft] = useState(() => toDraft(saved));
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(toDraft(saved));
  const until = saved.notice?.until ?? null;

  const change = (update: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...update }));
    setState('idle');
    setError(null);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setState('saving');
    setError(null);
    const { text, showFor, ...rest } = draft;
    const ms = FOR.find((entry) => entry.value === showFor)?.ms ?? null;
    const end = ms === null ? null : new Date(Date.now() + ms).toISOString();
    try {
      const next = await api.moderation.saveSettings({
        ...rest,
        notice: text.trim() ? { text: text.trim(), until: showFor === 'keep' ? until : end } : null,
      });
      onSaved(next);
      setDraft(toDraft(next));
      setState('saved');
    } catch (failure) {
      setError(readError(failure, 'Could not save the settings.').message);
      setState('idle');
    }
  };

  return (
    <form className="space-y-5" onSubmit={(event) => void save(event)}>
      <div className="max-w-md space-y-3">
        <Switch
          label="New accounts allowed"
          checked={draft.registrationOpen}
          onChange={(event) => change({ registrationOpen: event.target.checked })}
        />
        <Switch
          label="Guests may chat"
          checked={draft.guestChat}
          onChange={(event) => change({ guestChat: event.target.checked })}
        />
      </div>
      <Words words={draft.blockedWords} onChange={(blockedWords) => change({ blockedWords })} />
      <div className="space-y-2">
        <div className="flex justify-between gap-4">
          <Label htmlFor="site-notice">Notice at the top of the site</Label>
          <span className="text-sm tabular-nums text-[var(--muted-foreground)]">
            {draft.text.length}/{NOTICE_LENGTH}
          </span>
        </div>
        <textarea
          id="site-notice"
          rows={2}
          maxLength={NOTICE_LENGTH}
          placeholder="No notice"
          className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--card)] px-3 py-2 text-base placeholder:text-[var(--muted-foreground)] sm:text-[15px]"
          value={draft.text}
          onChange={(event) => change({ text: event.target.value })}
        />
        {draft.text.trim() ? (
          <div className="max-w-xs">
            <Select
              aria-label="How long the notice is shown"
              value={draft.showFor}
              onChange={(event) => change({ showFor: event.target.value })}
            >
              {until ? <option value="keep">Until {formatTime(until)}</option> : null}
              {FOR.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!changed || state === 'saving'}>
          {state === 'saving' ? 'Saving...' : 'Save settings'}
        </Button>
        {changed && state !== 'saving' ? (
          <Button type="button" variant="ghost" onClick={() => change(toDraft(saved))}>
            Undo changes
          </Button>
        ) : null}
        <p role="status" className="text-sm text-[var(--muted-foreground)]">
          {state === 'saved' ? 'Saved.' : changed && state === 'idle' ? 'Not saved yet.' : ''}
        </p>
      </div>
    </form>
  );
}

export function Settings() {
  const [state, setState] = useState<Loaded<SiteSettings>>({});
  // Not repeated: a refresh would replace what is being typed.
  const load = useCallback(async () => {
    try {
      setState({ data: await api.moderation.getSettings() });
    } catch (failure) {
      setState({ error: readError(failure, 'Could not load the settings.').message });
    }
  }, []);
  useEffect(() => void load(), [load]);

  return (
    <Section title="Settings">
      <ListState state={state} retry={load} empty="">
        {(settings) => <SettingsForm saved={settings} onSaved={(data) => setState({ data })} />}
      </ListState>
    </Section>
  );
}
