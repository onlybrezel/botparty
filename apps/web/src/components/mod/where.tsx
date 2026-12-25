'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

export const VIEWS = {
  overview: 'Overview',
  reports: 'Reports',
  chat: 'Chat',
  bans: 'Bans',
  robots: 'Robots',
  users: 'Users',
  log: 'Log',
  system: 'System',
} as const;
export type View = keyof typeof VIEWS;

/** What is open on the moderation page. It is kept in the address. */
export type Where = {
  view?: View | undefined;
  person?: string | undefined;
  robot?: string | undefined;
  filter?: string | undefined;
};

const isView = (value: string | null): value is View => value !== null && value in VIEWS;

export function useWhere(): Where & { view: View } {
  const search = useSearchParams();
  const view = search.get('view');
  return {
    view: isView(view) ? view : 'overview',
    person: search.get('person') ?? undefined,
    robot: search.get('robot') ?? undefined,
    filter: search.get('filter') ?? undefined,
  };
}

export function modHref({ view, ...rest }: Where) {
  const search = new URLSearchParams();
  if (view && view !== 'overview') search.set('view', view);
  for (const [name, value] of Object.entries(rest)) if (value) search.set(name, value);
  return search.size > 0 ? `/mod?${search}` : '/mod';
}

/** Next keeps useSearchParams in step with the history, so nothing is asked from the server. */
export function goTo(where: Where) {
  window.history.pushState(null, '', modHref(where));
  if (window.scrollY > 0) window.scrollTo(0, 0);
}

/** For filters: Back leaves the view instead of going through every filter. */
export function changeWhere(where: Where) {
  window.history.replaceState(null, '', modHref(where));
}

export function ModLink({
  to,
  className = 'font-semibold hover:underline',
  children,
}: {
  to: Where;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={modHref(to)}
      prefetch={false}
      className={className}
      onNavigate={(event) => {
        event.preventDefault();
        goTo(to);
      }}
    >
      {children}
    </Link>
  );
}

export const isGuest = (id: string) => id.startsWith('guest:');

export function PersonLink({
  person,
}: {
  person: { id: string; username: string; displayName?: string | null };
}) {
  const name = person.displayName || person.username;
  // Guests have no account that could be opened.
  if (isGuest(person.id)) return <span className="font-semibold">{name}</span>;
  return <ModLink to={{ view: 'users', person: person.id }}>{name}</ModLink>;
}
