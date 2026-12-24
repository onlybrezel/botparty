'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NeedsAttention } from '@/components/mod/needs-attention';
import { RobotsView } from '@/components/mod/robots-view';
import { SystemView } from '@/components/mod/system-view';
import { UsersView } from '@/components/mod/users-view';
import { Button, buttonVariants } from '@/components/ui/button';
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
      <h1 className="text-2xl font-black sm:text-3xl">Moderation</h1>
      {error ? <p role="alert">{error}</p> : null}
      {!role && !error ? <p className="text-[var(--muted-foreground)]">Loading...</p> : null}
      {role ? (
        <>
          <nav aria-label="Moderation sections" className="flex flex-wrap gap-2">
            {VIEWS.filter((name) => name !== 'System' || isAdmin).map((name) => (
              <Button
                key={name}
                type="button"
                variant={view === name ? 'default' : 'secondary'}
                aria-current={view === name ? 'page' : undefined}
                onClick={() => setView(name)}
              >
                {name}
              </Button>
            ))}
            {isAdmin && releaseFeatures.billing ? (
              <Link href="/mod/billing" className={buttonVariants({ variant: 'secondary', className: 'touch-target' })}>
                Billing
              </Link>
            ) : null}
            {isAdmin && releaseFeatures.payouts ? (
              <Link href="/mod/payouts" className={buttonVariants({ variant: 'secondary', className: 'touch-target' })}>
                Payouts
              </Link>
            ) : null}
          </nav>
          {view === 'Needs attention' ? <NeedsAttention /> : null}
          {view === 'Robots' ? <RobotsView isAdmin={isAdmin} /> : null}
          {view === 'Users' ? <UsersView isAdmin={isAdmin} /> : null}
          {view === 'System' && isAdmin ? <SystemView /> : null}
        </>
      ) : null}
    </div>
  );
}
