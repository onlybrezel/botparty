'use client';

import { useCallback, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/store';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

type Health = Awaited<ReturnType<typeof api.health>>;
type Stats = Awaited<ReturnType<typeof api.getPlatformStats>>;

export default function StatusPage() {
  const { role, accessToken, hasHydrated } = useAuth();
  const isStaff = Boolean(accessToken) && (role === 'ADMIN' || role === 'MOD');
  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  const load = useCallback(async () => {
    const [nextHealth, nextStats] = await Promise.all([
      api.health().catch(() => null),
      api.getPlatformStats().catch(() => null),
    ]);
    setHealth(nextHealth);
    setStats(nextStats);
  }, []);
  useVisibilityPolling(load, { enabled: isStaff, intervalMs: 15_000, hiddenIntervalMs: null });

  if (!hasHydrated) return null;

  const rows: Array<[string, string | number]> = [
    ...Object.entries(health?.checks ?? {}),
    ...(stats
      ? [
          ['Live robots', stats.liveRobots],
          ['Viewers', stats.totalLiveViewers],
          ['Waiting', stats.activeQueueEntries],
        ] satisfies Array<[string, string | number]>
      : []),
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-[22px] font-bold leading-tight">Status</h1>
      {!isStaff ? (
        <p className="mt-6 text-[var(--muted-foreground)]">Only staff can see this page.</p>
      ) : (
        <>
          <p className="mt-3">
            {health ? (health.status === 'healthy' ? 'Everything is running.' : 'Something is not working.') : 'No answer from the server.'}
          </p>
          <dl className="mt-6 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--card)]">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 px-4 py-3 text-sm">
                <dt className="text-[var(--muted-foreground)]">{label}</dt>
                <dd className="font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
