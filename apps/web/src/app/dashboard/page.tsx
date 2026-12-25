'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Plus } from 'lucide-react';
import { NameRobot, StartRobot } from '@/components/dashboard/add-robot';
import { RobotList } from '@/components/dashboard/robot-list';
import { RobotPage } from '@/components/dashboard/robot-page';
import { Button, buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { readError, type OwnerRobot } from '@/lib/api/owner';
import { useAuth } from '@/lib/store';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

const ADD_HASH = '#new-robot';

const linkClass =
  'inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]';

export default function DashboardPage() {
  const router = useRouter();
  const { accessToken, hasHydrated } = useAuth();
  const [robots, setRobots] = useState<OwnerRobot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosenId = useSearchParams().get('robot');
  const [adding, setAdding] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  // Counts local changes, so an older answer from the server never overwrites them.
  const changesRef = useRef(0);

  useEffect(() => {
    const readHash = () => setAdding(window.location.hash === ADD_HASH);
    readHash();
    window.addEventListener('hashchange', readHash);
    return () => window.removeEventListener('hashchange', readHash);
  }, []);

  useEffect(() => {
    if (hasHydrated && !accessToken) router.replace('/login');
  }, [accessToken, hasHydrated, router]);

  const load = useCallback(async () => {
    const changes = changesRef.current;
    try {
      const rows = await api.robots.getMyRobots();
      if (changes !== changesRef.current) return;
      setRobots(rows);
      setError(null);
    } catch (failure) {
      setError(readError(failure, 'Could not load your robots.').message);
    }
  }, []);

  useVisibilityPolling(load, {
    enabled: hasHydrated && Boolean(accessToken),
    intervalMs: startingId ? 3_000 : 10_000,
  });

  const updateRobot = useCallback((updated: OwnerRobot) => {
    changesRef.current += 1;
    setRobots((current) =>
      (current ?? []).map((robot) => (robot.id === updated.id ? { ...robot, ...updated } : robot)),
    );
  }, []);

  const goTo = (path: string) => {
    setAdding(false);
    router.push(path);
  };

  const keepCode = (robotId: string, code: string) =>
    setCodes((current) => ({ ...current, [robotId]: code }));

  const created = (robot: OwnerRobot) => {
    changesRef.current += 1;
    setRobots((current) => [...(current ?? []), robot]);
    if (robot.claimToken) keepCode(robot.id, robot.claimToken);
    setStartingId(robot.id);
    goTo(`/dashboard?robot=${robot.id}`);
  };

  const deleted = (robotId: string) => {
    changesRef.current += 1;
    setRobots((current) => (current ?? []).filter((robot) => robot.id !== robotId));
    goTo('/dashboard');
  };

  if (!robots) {
    return (
      <div className="mx-auto max-w-[70rem] space-y-4 px-4 py-8" aria-busy={error ? undefined : true}>
        <h1 className="text-[22px] font-bold leading-tight">My robots</h1>
        {error ? (
          <div role="alert" className="space-y-3">
            <p>{error}</p>
            <Button type="button" variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="animate-late text-[var(--muted-foreground)]">Loading...</p>
        )}
      </div>
    );
  }

  const chosen = robots.find((robot) => robot.id === chosenId);
  const robot = adding ? undefined : (chosen ?? (robots.length === 1 ? robots[0] : undefined));

  if (robot) {
    const code = codes[robot.id] ?? null;
    const onCode = (next: string) => keepCode(robot.id, next);
    return (
      <div className="mx-auto max-w-[70rem] space-y-4 px-4 pb-12 pt-4 sm:px-7 sm:pt-5">
        <nav aria-label="My robots" className="flex items-center justify-between gap-3">
          {robots.length > 1 ? (
            <Link href="/dashboard" className={linkClass}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              My robots
            </Link>
          ) : (
            <span />
          )}
          <a href={ADD_HASH} className={linkClass}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add robot
          </a>
        </nav>
        {startingId === robot.id ? (
          <>
            <h1 className="text-[22px] font-bold leading-tight">{robot.name}</h1>
            <StartRobot
              robot={robot}
              code={code}
              onCode={onCode}
              onRobot={updateRobot}
              onDone={() => setStartingId(null)}
            />
          </>
        ) : (
          <RobotPage
            key={robot.id}
            robot={robot}
            others={robots.filter((other) => other.id !== robot.id)}
            code={code}
            onCode={onCode}
            onRobot={updateRobot}
            onDeleted={() => deleted(robot.id)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[70rem] space-y-4 px-4 pb-12 pt-4 sm:px-7 sm:pt-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold leading-tight">{adding ? 'Add robot' : 'My robots'}</h1>
        {adding ? (
          robots.length > 0 && (
            <Button type="button" variant="ghost" onClick={() => goTo('/dashboard')}>
              Cancel
            </Button>
          )
        ) : robots.length > 0 ? (
          <a href={ADD_HASH} className={buttonVariants()}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add robot
          </a>
        ) : null}
      </header>
      {adding ? (
        <NameRobot onCreated={created} />
      ) : robots.length === 0 ? (
        <div className="flex flex-col items-center gap-4 border-t border-[var(--border)] px-4 py-16 text-center">
          <p>No robots yet.</p>
          <a href={ADD_HASH} className={buttonVariants()}>
            Add robot
          </a>
        </div>
      ) : (
        <RobotList robots={robots} />
      )}
    </div>
  );
}
