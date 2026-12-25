'use client';

import Link from 'next/link';
import { Bell } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { showBrowserNotification } from '@/lib/browser-notification';
import type { NotificationRecord } from '@/lib/api/notifications';
import { fadeAway } from '@/lib/fade-away';
import { timeAgo } from '@/lib/relative-time';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

export function NotificationCenter({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    const result = await api.notifications.list();
    setItems(result.items);
    setUnread(result.unreadCount);
    for (const item of result.items) {
      if (!item.browserRequested || item.readAt) continue;
      const key = `botparty.notification.shown.${item.id}`;
      if (sessionStorage.getItem(key)) continue;
      showBrowserNotification(item.title, item.body, item.id);
      sessionStorage.setItem(key, '1');
    }
  }, [enabled]);

  useVisibilityPolling(load, { enabled, intervalMs: 30_000, hiddenIntervalMs: null });

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void load().catch((error: unknown) => {
      console.error('Failed to refresh notifications', error);
    });
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, load]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('keydown', closeWithEscape);
    return () => document.removeEventListener('keydown', closeWithEscape);
  }, [open]);

  const markRead = async (item: NotificationRecord) => {
    if (!item.readAt) {
      try {
        await api.notifications.markRead(item.id);
      } catch (error) {
        console.error('Failed to mark notification as read', error);
        return;
      }
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry));
      setUnread((current) => Math.max(0, current - 1));
    }
    setOpen(false);
  };

  if (!enabled) return null;
  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={unread > 0 ? `${unread} unread notifications` : 'Notifications'}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg transition-colors hover:bg-[var(--muted)] aria-expanded:bg-[var(--muted)]"
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 ? (
          <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-[var(--destructive)] px-1 text-center text-[10px] font-bold text-white">
            {Math.min(unread, 99)}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={fadeAway}
          id="notification-panel"
          role="dialog"
          aria-label="Notifications"
          className="animate-panel absolute -right-[3.75rem] top-full z-50 mt-3.5 w-[min(22rem,calc(100vw-2rem))] origin-top-right overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-xl shadow-black/20 lg:right-0 lg:mt-4"
        >
          <div className="flex min-h-12 items-center justify-between border-b border-[var(--border)] pl-4 pr-2">
            <span className="text-[15px] font-semibold">Notifications</span>
            {unread > 0 ? (
              <button
                type="button"
                className="rounded-lg px-2 text-sm font-medium text-[var(--link)] transition-colors hover:bg-[var(--muted)]"
                onClick={() => void api.notifications.markAllRead().then(() => {
                  setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })));
                  setUnread(0);
                }).catch((error: unknown) => {
                  console.error('Failed to mark notifications as read', error);
                })}
              >
                Mark all read
              </button>
            ) : null}
          </div>
          <div className="max-h-96 overflow-y-auto overscroll-contain">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[var(--muted-foreground)]">No notifications yet.</p>
            ) : items.map((item) => (
              <Link
                key={item.id}
                href={item.actionUrl ?? '/'}
                onClick={() => void markRead(item)}
                className="relative block border-b border-[var(--border)] py-3 pl-7 pr-4 transition-colors last:border-0 hover:bg-[var(--muted)]"
              >
                {item.readAt ? null : (
                  <span className="absolute left-3 top-[1.15rem] h-2 w-2 rounded-full bg-[var(--primary)]">
                    <span className="sr-only">New: </span>
                  </span>
                )}
                <p className="flex justify-between gap-3 text-sm">
                  <span className={item.readAt ? 'font-medium' : 'font-semibold'}>{item.title}</span>
                  <span className="shrink-0 text-[13px] text-[var(--muted-foreground)]">{timeAgo(item.createdAt)}</span>
                </p>
                <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">{item.body}</p>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
