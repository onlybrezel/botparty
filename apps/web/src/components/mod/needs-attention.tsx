'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Section } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { ownerApi, readError, type RobotReport } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

type Overview = Awaited<ReturnType<typeof api.moderation.getModerationOverview>>;
type Blocked = Awaited<ReturnType<typeof api.moderation.getGlobalProfanityOverview>>;
type Loaded<T> = { data: T } | { error: string } | null;

const TIMEOUT_SECONDS = 10 * 60;

const time = (value: string | number) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function useLoad<T>(task: () => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>(null);
  const load = useCallback(async () => {
    try {
      setState({ data: await task() });
    } catch (error) {
      setState((current) =>
        current && 'data' in current
          ? current
          : { error: readError(error, 'Could not load this list.').message },
      );
    }
  }, [task]);
  useVisibilityPolling(load, { intervalMs: 15_000 });
  return [state, load] as const;
}

function List<T>({
  title,
  state,
  empty,
  children,
}: {
  title: string;
  state: Loaded<T[]>;
  empty: string;
  children: (item: T) => ReactNode;
}) {
  return (
    <Section title={title}>
      {!state ? (
        <p className="text-sm text-[var(--muted-foreground)]">Loading...</p>
      ) : 'error' in state ? (
        <p role="alert" className="text-sm">
          {state.error}
        </p>
      ) : state.data.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">{empty}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">{state.data.map(children)}</ul>
      )}
    </Section>
  );
}

function Row({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-64 text-sm">{children}</div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </li>
  );
}

const getOverview = () => api.moderation.getModerationOverview();
const getBlocked = () => api.moderation.getGlobalProfanityOverview();

const restrictionsOf = (state: Loaded<Overview>): Loaded<Overview['activeRestrictions']> =>
  state && 'data' in state ? { data: state.data.activeRestrictions } : state;
const messagesOf = (state: Loaded<Blocked>): Loaded<Blocked['events']> =>
  state && 'data' in state ? { data: state.data.events } : state;

export function NeedsAttention() {
  const [reports, loadReports] = useLoad(ownerApi.getOpenReports);
  const [overview, loadOverview] = useLoad(getOverview);
  const [blocked, loadBlocked] = useLoad(getBlocked);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<unknown>, done: string, reload: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
      pushToast(done, 'success');
      await reload();
    } catch (error) {
      pushToast(readError(error, 'That did not work.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  const restrict = (event: Blocked['events'][number], action: 'TIMEOUT' | 'BAN') =>
    run(
      () =>
        api.moderation.moderateRobotUser(event.robotId, {
          targetUserId: event.userId,
          action,
          reason: 'Blocked message',
          ...(action === 'TIMEOUT' ? { durationSec: TIMEOUT_SECONDS } : {}),
        }),
      action === 'BAN'
        ? `${event.username} is banned from ${event.robotName}.`
        : `${event.username} is timed out for 10 minutes.`,
      async () => {
        await Promise.all([loadOverview(), loadBlocked()]);
      },
    );

  const takeOffline = (robot: NonNullable<RobotReport['robot']>) => {
    if (!window.confirm(`Take ${robot.name} offline? It is disconnected and hidden until you allow it again.`)) {
      return;
    }
    void run(() => ownerApi.takeRobotOffline(robot.id), `${robot.name} is offline.`, loadReports);
  };

  return (
    <div className="space-y-4">
      <List title="Open reports" state={reports} empty="No open reports.">
        {(report) => (
          <Row
            key={report.id}
            actions={
              <>
                {report.robot && !report.robot.takenOffline ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={busy}
                    onClick={() => report.robot && takeOffline(report.robot)}
                  >
                    Take robot offline
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(() => ownerApi.resolveReport(report.id), 'Report closed.', loadReports)
                  }
                >
                  Close report
                </Button>
              </>
            }
          >
            <p className="font-semibold">
              {[report.robot?.name, report.user?.username].filter(Boolean).join(', ') || 'Deleted'}:{' '}
              {report.reason}
            </p>
            {report.details ? <p className="mt-1 break-words">{report.details}</p> : null}
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {report.reporter ? `From ${report.reporter.username}, ` : ''}
              {time(report.createdAt)}
              {report.robot?.takenOffline ? ', robot taken offline' : ''}
            </p>
          </Row>
        )}
      </List>

      <List title="Bans and timeouts" state={restrictionsOf(overview)} empty="No active bans or timeouts.">
        {(entry) => (
          <Row
            key={entry.id}
            actions={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                aria-label={`Lift ${entry.action === 'BAN' ? 'ban' : 'timeout'} for ${entry.user.username}`}
                onClick={() =>
                  void run(
                    () =>
                      api.moderation.moderateRobotUser(entry.robot.id, {
                        targetUserId: entry.user.id,
                        action: 'UNBAN',
                      }),
                    `${entry.user.username} can join ${entry.robot.name} again.`,
                    loadOverview,
                  )
                }
              >
                {entry.action === 'BAN' ? 'Lift ban' : 'Lift timeout'}
              </Button>
            }
          >
            <p className="font-semibold">
              {entry.user.displayName ?? entry.user.username}{' '}
              <span className="font-normal">
                {entry.action === 'BAN' ? 'banned from' : 'timed out from'} {entry.robot.name}
              </span>
            </p>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {entry.expiresAt ? `Until ${time(entry.expiresAt)}` : 'No end date'}
              {entry.reason ? `, ${entry.reason}` : ''}
            </p>
          </Row>
        )}
      </List>

      <List title="Blocked messages" state={messagesOf(blocked)} empty="No blocked messages.">
        {(event) => (
          <Row
            key={`${event.ts}-${event.userId}-${event.content}`}
            actions={
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void restrict(event, 'TIMEOUT')}
                >
                  Time out 10 minutes
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void restrict(event, 'BAN')}
                >
                  Ban
                </Button>
              </>
            }
          >
            <p className="break-words">
              <span className="font-semibold">{event.username}</span>: {event.content}
            </p>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {event.robotName}, {time(event.ts)}
            </p>
          </Row>
        )}
      </List>
    </div>
  );
}
