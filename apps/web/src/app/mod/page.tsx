'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NeedsAttention } from '@/components/mod/needs-attention';
import { RobotsView } from '@/components/mod/robots-view';
import { SystemView } from '@/components/mod/system-view';
import { UsersView } from '@/components/mod/users-view';
import { tabClass } from '@/components/ui/selected';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { releaseFeatures } from '@/lib/release-features';
import { useAuth } from '@/lib/store';

const VIEWS = ['Needs attention', 'Robots', 'Users', 'System'] as const;
type View = (typeof VIEWS)[number];

export default function ModPage() {
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('Needs attention');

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

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:py-8">
      <h1 className="text-[22px] font-bold leading-tight">Moderation</h1>
      {error ? <p role="alert">{error}</p> : null}
      {!role && !error ? <p className="animate-late text-[var(--muted-foreground)]">Loading...</p> : null}
      {role ? (
        <>
          <nav aria-label="Moderation sections" className="flex flex-wrap gap-x-6 border-b border-[var(--border)]">
            {VIEWS.filter((name) => name !== 'System' || isAdmin).map((name) => (
              <button
                key={name}
                type="button"
                className={tabClass(view === name)}
                aria-current={view === name ? 'page' : undefined}
                onClick={() => setView(name)}
              >
                {name}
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
          <div key={view} className="animate-fade-in">
            {view === 'Needs attention' ? <NeedsAttention /> : null}
            {view === 'Robots' ? <RobotsView isAdmin={isAdmin} /> : null}
            {view === 'Users' ? <UsersView isAdmin={isAdmin} /> : null}
            {view === 'System' && isAdmin ? <SystemView /> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
