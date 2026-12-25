'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, type UserSessionRecord } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { useAuth } from '@/lib/store';

export default function RecordingsPage() {
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [sessions, setSessions] = useState<UserSessionRecord[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!hasHydrated) return;
    if (!accessToken) {
      router.replace(loginPath('/sessions'));
      return;
    }
    let active = true;
    api.setToken(accessToken);
    api.sessions
      .getMySessions(200)
      .then((result) => {
        if (active) setSessions(result.filter((session) => (session._count?.recordings ?? 0) > 0));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [accessToken, hasHydrated, router]);

  if (!hasHydrated || !accessToken) return null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-[22px] font-bold leading-tight">My recordings</h1>
      {failed ? (
        <p role="alert" className="mt-6 text-[var(--destructive)]">Recordings could not be loaded. Reload the page.</p>
      ) : sessions === null ? (
        <p className="animate-late mt-6 text-[var(--muted-foreground)]">Loading…</p>
      ) : sessions.length === 0 ? (
        <p className="mt-6 text-[var(--muted-foreground)]">No recordings yet.</p>
      ) : (
        <ul className="mt-6 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--card)]">
          {sessions.map((session) => (
            <li key={session.id}>
              <Link
                href={`/sessions/${session.id}`}
                className="flex items-center justify-between gap-4 px-4 py-4 transition hover:bg-[var(--muted)]"
              >
                <span className="font-semibold">{session.robot.name}</span>
                <span className="text-sm text-[var(--muted-foreground)]">
                  {new Date(session.startedAt).toLocaleString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
