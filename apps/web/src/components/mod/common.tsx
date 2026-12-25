'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { chipClass } from '@/components/ui/selected';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { timeAgo } from '@/lib/relative-time';
import { cn } from '@/lib/utils';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

export type Loaded<T> = { data?: T; error?: string };

/** For links that look like the small buttons next to them. */
export const smallLink = cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'touch-target');

export const formatTime = (value: string | number) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const endsText = (expiresAt: string | null) => {
  if (!expiresAt) return 'No end date';
  const left = Date.parse(expiresAt) - Date.now();
  return left < 60_000 ? 'Ends in less than a minute' : `Ends ${timeAgo(expiresAt)}`;
};

export function Ago({ at }: { at: string }) {
  return (
    <time dateTime={at} title={formatTime(at)}>
      {timeAgo(at)}
    </time>
  );
}

/** Loads something now, every few seconds and when `task` changes. */
export function useLoad<T>(task: () => Promise<T>, intervalMs = 15_000) {
  const [state, setState] = useState<Loaded<T>>({});
  const newest = useRef(0);
  const load = useCallback(async () => {
    const run = ++newest.current;
    try {
      const data = await task();
      if (run === newest.current) setState({ data });
    } catch (error) {
      if (run !== newest.current) return;
      const { message } = readError(error, 'Try again in a moment.');
      setState((current) => ({ ...current, error: message }));
    }
  }, [task]);
  useVisibilityPolling(load, { intervalMs });

  // The first time is up to the polling.
  const loaded = useRef(load);
  useEffect(() => {
    if (loaded.current === load) return;
    loaded.current = load;
    void load();
  }, [load]);
  return [state, load] as const;
}

type Page<T> = { items: T[]; next: string | null };

/** Keeps the older pages that are already open when the newest one is loaded again. */
export function mergeNewest<T extends { id: string }>(current: Page<T> | undefined, newest: Page<T>) {
  const last = newest.items.at(-1)?.id;
  const index = current && last ? current.items.findIndex((item) => item.id === last) : -1;
  if (!current || index < 0 || index === current.items.length - 1) return newest;
  return { items: [...newest.items, ...current.items.slice(index + 1)], next: current.next };
}

export function usePages<T extends { id: string }>(
  fetchPage: (before?: string) => Promise<Page<T>>,
  intervalMs: number,
) {
  const [state, setState] = useState<Loaded<Page<T>>>({});
  const [loadingMore, setLoadingMore] = useState(false);
  const newest = useRef(0);

  const load = useCallback(async () => {
    const run = ++newest.current;
    try {
      const page = await fetchPage();
      if (run === newest.current) setState((current) => ({ data: mergeNewest(current.data, page) }));
    } catch (error) {
      if (run !== newest.current) return;
      const { message } = readError(error, 'Try again in a moment.');
      setState((current) => ({ ...current, error: message }));
    }
  }, [fetchPage]);

  const next = state.data?.next;
  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const older = await fetchPage(next);
      setState((current) => {
        if (current.data?.next !== next) return current;
        const known = new Set(current.data.items.map((item) => item.id));
        const items = [...current.data.items, ...older.items.filter((item) => !known.has(item.id))];
        return { ...current, data: { items, next: older.next } };
      });
    } catch (error) {
      pushToast(readError(error, 'Could not load more.').message, 'error', 3200);
    } finally {
      setLoadingMore(false);
    }
  };

  useVisibilityPolling(load, { intervalMs });
  return { state, load, more: next ? { loading: loadingMore, load: loadMore } : null };
}

export function MoreButton({ more, label }: { more: { loading: boolean; load: () => Promise<void> } | null; label: string }) {
  if (!more) return null;
  return (
    <Button type="button" variant="secondary" disabled={more.loading} onClick={() => void more.load()}>
      {more.loading ? 'Loading...' : label}
    </Button>
  );
}

/** Shows what is missing: still loading, an error with a way to try again, or nothing there. */
export function ListState<T>({
  state,
  retry,
  isEmpty = (data) => Array.isArray(data) && data.length === 0,
  empty,
  children,
}: {
  state: Loaded<T>;
  retry: () => Promise<void>;
  isEmpty?: (data: T) => boolean;
  empty: string;
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {state.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <p>
            {state.data === undefined ? 'This could not be loaded.' : 'This may be out of date.'} {state.error}
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void retry()}>
            Try again
          </Button>
        </div>
      ) : null}
      {state.data !== undefined ? (
        isEmpty(state.data) ? (
          <p className="py-2 text-[15px] text-[var(--muted-foreground)]">{empty}</p>
        ) : (
          children(state.data)
        )
      ) : state.error ? null : (
        <p className="animate-late text-sm text-[var(--muted-foreground)]">Loading...</p>
      )}
    </>
  );
}

/** Runs one action at a time and says how it went. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(
    task: () => Promise<T>,
    done: string | ((result: T) => string),
    after?: () => unknown,
  ) => {
    setBusy(true);
    try {
      const result = await task();
      pushToast(typeof done === 'string' ? done : done(result), 'success');
      await after?.();
    } catch (error) {
      pushToast(readError(error, 'That did not work.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export function Filters<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Readonly<Record<T, string>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {(Object.keys(options) as T[]).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          className={chipClass(key === value)}
          onClick={() => onChange(key)}
        >
          {options[key]}
        </button>
      ))}
    </div>
  );
}

export function LongText({ children }: { children: string }) {
  const [open, setOpen] = useState(false);
  const long = children.length > 240 || children.split('\n').length > 4;
  return (
    <div className="max-w-prose">
      <p className={long && !open ? 'line-clamp-4 break-words' : 'whitespace-pre-line break-words'}>{children}</p>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          className="-mb-2 text-sm font-medium text-[var(--link)] hover:underline"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

export type StaffRobot = {
  id: string;
  name: string;
  slug: string;
  visibility: string;
};

/** The robots to choose from. Without them the choice stays empty. */
export function useRobots() {
  const [robots, setRobots] = useState<StaffRobot[]>([]);
  useEffect(() => {
    let active = true;
    api.moderation
      .getModerationOverview()
      .then((overview) => {
        if (active) setRobots([...overview.robots].sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((error: unknown) => {
        if (active) pushToast(readError(error, 'Could not load the robots.').message, 'error', 3200);
      });
    return () => {
      active = false;
    };
  }, []);
  return robots;
}

export const askTakeOffline = (name: string) =>
  window.confirm(`Take ${name} offline? It is disconnected and hidden until you allow it again.`);
