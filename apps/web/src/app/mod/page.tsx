'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { goTo, useWhere, VIEWS, type View } from '@/components/mod/where';
import { tabClass } from '@/components/ui/selected';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { releaseFeatures } from '@/lib/release-features';
import { useAuth } from '@/lib/store';

const loading = () => <p className="animate-late text-[var(--muted-foreground)]">Loading...</p>;
const OverviewView = dynamic(() => import('@/components/mod/overview-view').then((m) => m.OverviewView), { loading });
const ReportsView = dynamic(() => import('@/components/mod/reports-view').then((m) => m.ReportsView), { loading });
const ChatView = dynamic(() => import('@/components/mod/chat-view').then((m) => m.ChatView), { loading });
const BansView = dynamic(() => import('@/components/mod/bans-view').then((m) => m.BansView), { loading });
const RobotsView = dynamic(() => import('@/components/mod/robots-view').then((m) => m.RobotsView), { loading });
const UsersView = dynamic(() => import('@/components/mod/users-view').then((m) => m.UsersView), { loading });
const LogView = dynamic(() => import('@/components/mod/log-view').then((m) => m.LogView), { loading });
const SystemView = dynamic(() => import('@/components/mod/system-view').then((m) => m.SystemView), { loading });

export default function ModPage() {
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { view: asked, person } = useWhere();
  const tabs = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!hasHydrated) return;
    if (!accessToken) {
      router.replace('/login');
      return;
    }
    let active = true;
    api.users
      .getMe()
      .then((me) => {
        if (!active) return;
        if (me.role === 'ADMIN' || me.role === 'MOD') setRole(me.role);
        else router.replace('/dashboard');
      })
      .catch(
        (failure: unknown) =>
          active && setError(readError(failure, 'Could not open this page.').message),
      );
    return () => {
      active = false;
    };
  }, [accessToken, hasHydrated, router]);

  const isAdmin = role === 'ADMIN';
  const view = asked === 'system' && !isAdmin ? 'overview' : asked;

  // On phones the row is wider than the screen.
  useEffect(() => {
    const row = tabs.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && tab) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [view, role]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:py-8">
      <h1 className="text-[22px] font-bold leading-tight">Moderation</h1>
      {error ? <p role="alert">{error}</p> : null}
      {!role && !error ? <p className="animate-late text-[var(--muted-foreground)]">Loading...</p> : null}
      {role ? (
        <>
          <div className="-mx-4 border-b border-[var(--border)] sm:mx-0">
            <nav
              ref={tabs}
              aria-label="Moderation sections"
              className="relative -mb-px flex gap-x-6 overflow-x-auto px-4 pb-px [scrollbar-width:none] sm:px-0"
            >
              {(Object.keys(VIEWS) as View[])
                .filter((name) => name !== 'system' || isAdmin)
                .map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={tabClass(view === name)}
                    aria-current={view === name ? 'page' : undefined}
                    onClick={() => goTo({ view: name })}
                  >
                    {VIEWS[name]}
                  </button>
                ))}
              {isAdmin && releaseFeatures.billing ? (
                <Link href="/mod/billing" className={tabClass(false)}>
                  Billing
                </Link>
              ) : null}
              {isAdmin && releaseFeatures.payouts ? (
                <Link href="/mod/payouts" className={tabClass(false)}>
                  Payouts
                </Link>
              ) : null}
            </nav>
          </div>
          <div key={view === 'users' ? `${view}-${person ?? ''}` : view} className="animate-fade-in">
            {view === 'overview' ? <OverviewView /> : null}
            {view === 'reports' ? <ReportsView /> : null}
            {view === 'chat' ? <ChatView /> : null}
            {view === 'bans' ? <BansView /> : null}
            {view === 'robots' ? <RobotsView isAdmin={isAdmin} /> : null}
            {view === 'users' ? <UsersView isAdmin={isAdmin} /> : null}
            {view === 'log' ? <LogView /> : null}
            {view === 'system' ? <SystemView /> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
