'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Ellipsis } from 'lucide-react';
import { fadeAway } from '@/lib/fade-away';
import { buttonVariants } from './button';

export type MenuItem = {
  label: string;
  /** Opens a page instead of running something. */
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
};

/** A button with three dots and the actions that are needed less often. */
export function Menu({ label, items }: { label: string; items: readonly MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  const show = useCallback((node: HTMLDivElement | null) => {
    if (!node) return undefined;
    const top = button.current?.getBoundingClientRect().top ?? 0;
    if (node.getBoundingClientRect().bottom > window.innerHeight && top > node.offsetHeight + 80) {
      Object.assign(node.style, { top: 'auto', bottom: '100%', transformOrigin: 'bottom right' });
    }
    node.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
    return fadeAway(node);
  }, []);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  const close = () => {
    button.current?.focus();
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      close();
      return;
    }
    const entries = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
    ];
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (current + 1) % entries.length,
      ArrowUp: (current <= 0 ? entries.length : current) - 1,
      Home: 0,
      End: entries.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    entries[next]?.focus();
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={buttonVariants({
          variant: 'ghost',
          size: 'icon',
          className: 'w-11 aria-expanded:bg-[var(--muted)]',
        })}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <Ellipsis className="h-5 w-5" aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={show}
          id={id}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          onKeyDown={onKeyDown}
          className="animate-panel absolute right-0 top-full z-40 my-1 w-max min-w-52 max-w-[calc(100vw-2rem)] origin-top-right rounded-xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-xl shadow-black/20"
        >
          {items.map((item) => {
            const className = `flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left text-[15px] transition-colors hover:bg-[var(--muted)] focus-visible:bg-[var(--muted)] focus-visible:outline-none disabled:opacity-60 ${
              item.danger ? 'text-red-700 dark:text-red-300' : ''
            }`;
            const select = () => {
              close();
              item.onSelect?.();
            };
            return item.href ? (
              <Link
                key={item.label}
                href={item.href}
                prefetch={false}
                role="menuitem"
                tabIndex={-1}
                className={className}
                onClick={select}
              >
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={item.disabled}
                className={className}
                onClick={select}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
