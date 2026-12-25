'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, type UserSessionDetail } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { canonicalRobotPath } from '@/lib/robot-route';
import { useAuth } from '@/lib/store';

export default function RecordingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [session, setSession] = useState<UserSessionDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!hasHydrated) return;
    if (!accessToken) {
      router.replace(loginPath(`/sessions/${id}`));
      return;
    }
    let active = true;
    api.setToken(accessToken);
    api.sessions
      .getMySession(id)
      .then((result) => {
        if (active) setSession(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [accessToken, hasHydrated, id, router]);

  if (!hasHydrated || !accessToken) return null;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/sessions" className="text-sm font-medium text-[var(--link)] underline">
        My recordings
      </Link>
      {failed ? (
        <p role="alert" className="mt-6 text-[var(--destructive)]">This recording could not be loaded.</p>
      ) : !session ? (
        <p className="animate-late mt-6 text-[var(--muted-foreground)]">Loading…</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-bold leading-tight">{session.robot.name}</h1>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                {new Date(session.startedAt).toLocaleString()}
              </p>
            </div>
            <Link
              href={canonicalRobotPath({ ...session.robot, description: null })}
              className="rounded-lg border border-[var(--border)] px-4 py-2.5 text-sm font-semibold"
            >
              Open robot
            </Link>
          </div>
          {session.replayCandidates.length === 0 ? (
            <p className="mt-6 rounded-lg border border-dashed border-[var(--border)] p-8 text-center text-[var(--muted-foreground)]">
              No recording for this turn.
            </p>
          ) : (
            session.replayCandidates.map((recording, index) => {
              const label = session.replayCandidates.length > 1 ? `Camera ${index + 1}` : 'Recording';
              return (
                <figure key={recording.playbackPath} className="mt-6">
                  <video
                    controls
                    preload="metadata"
                    aria-label={label}
                    src={api.moderation.getAdminRecordingStreamUrl(recording)}
                    className="aspect-video w-full rounded-lg border border-[var(--border)] bg-black"
                  />
                  <figcaption className="mt-2 text-sm text-[var(--muted-foreground)]">
                    {recording.cameraId ?? label}
                  </figcaption>
                </figure>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
