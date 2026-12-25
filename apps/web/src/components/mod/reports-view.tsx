'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Menu, type MenuItem } from '@/components/ui/menu';
import { api } from '@/lib/api';
import type { StaffReport } from '@/lib/api/moderation';
import { ownerApi } from '@/lib/api/owner';
import { Ago, askTakeOffline, Filters, ListState, LongText, useAction, useLoad } from './common';
import { RestrictDialog, type RestrictTarget } from './restrict-dialog';
import { changeWhere, PersonLink, useWhere } from './where';

const FILTERS = { open: 'Open', closed: 'Closed' } as const;

function ReportList({ closed }: { closed: boolean }) {
  const fetchReports = useCallback(
    () => api.moderation.getReports(closed ? 'RESOLVED' : 'OPEN'),
    [closed],
  );
  const [state, load] = useLoad(fetchReports);
  const { busy, run } = useAction();
  const [target, setTarget] = useState<RestrictTarget | null>(null);

  const removeMessages = ({ robot, user }: StaffReport) => {
    if (!user) return;
    const where = robot ? `in ${robot.name}` : 'in all rooms';
    if (!window.confirm(`Remove all chat messages from ${user.username} ${where}? This cannot be undone.`)) return;
    void run(
      () => api.moderation.removeChatMessages({ userId: user.id, ...(robot ? { robotId: robot.id } : {}) }),
      ({ removed }) =>
        removed === 0
          ? `${user.username} has no chat messages ${where}.`
          : `${removed} ${removed === 1 ? 'message' : 'messages'} from ${user.username} removed.`,
    );
  };

  const moreFor = (report: StaffReport): MenuItem[] => {
    const { robot, user } = report;
    return [
      ...(robot ? [{ label: 'Open room', href: `/robot/${robot.slug}` }] : []),
      ...(user
        ? [{ label: 'Remove chat messages', disabled: busy, onSelect: () => removeMessages(report) }]
        : []),
      ...(robot && !robot.takenOffline
        ? [
            {
              label: 'Take robot offline',
              danger: true,
              disabled: busy,
              onSelect: () => {
                if (!askTakeOffline(robot.name)) return;
                void run(() => ownerApi.takeRobotOffline(robot.id), `${robot.name} is offline.`, load);
              },
            },
          ]
        : []),
    ];
  };

  return (
    <>
      <ListState state={state} retry={load} empty={closed ? 'No closed reports yet.' : 'No open reports.'}>
        {(reports) => (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {reports.map((report) => {
              const { robot, user, reporter } = report;
              const more = moreFor(report);
              return (
                <li key={report.id} className="space-y-3 py-4 text-[15px]">
                  <div className="min-w-0 space-y-1">
                    <p className="break-words">
                      <strong className="font-semibold">{report.reason}</strong>:{' '}
                      {user ? <PersonLink person={user} /> : null}
                      {user && robot ? ' in ' : ''}
                      {robot ? (
                        <Link href={`/robot/${robot.slug}`} prefetch={false} className="font-semibold hover:underline">
                          {robot.name}
                        </Link>
                      ) : null}
                      {user || robot ? null : 'the account or robot was deleted'}
                    </p>
                    {report.details ? <LongText>{report.details}</LongText> : null}
                    <p className="text-sm text-[var(--muted-foreground)]">
                      Reported {reporter ? <>by <PersonLink person={reporter} /> </> : null}
                      <Ago at={report.createdAt} />
                      {closed && report.resolvedAt ? <>, closed <Ago at={report.resolvedAt} /></> : null}
                      {robot?.takenOffline ? ', robot taken offline' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => api.moderation.setReportStatus(report.id, closed ? 'OPEN' : 'RESOLVED'),
                          closed ? 'Report is open again.' : 'Report closed.',
                          load,
                        )
                      }
                    >
                      {closed ? 'Reopen report' : 'Close report'}
                    </Button>
                    {user ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          setTarget({ person: user, robot: robot ?? undefined, reason: report.reason })
                        }
                      >
                        Time out or ban
                      </Button>
                    ) : null}
                    {more.length > 0 ? <Menu label={`More for this report: ${report.reason}`} items={more} /> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </ListState>
      {target ? <RestrictDialog target={target} onClose={() => setTarget(null)} onDone={load} /> : null}
    </>
  );
}

export function ReportsView() {
  const closed = useWhere().filter === 'closed';
  return (
    <div className="space-y-4">
      <Filters
        label="Which reports"
        options={FILTERS}
        value={closed ? 'closed' : 'open'}
        onChange={(filter) =>
          changeWhere({ view: 'reports', filter: filter === 'closed' ? filter : undefined })
        }
      />
      <ReportList key={String(closed)} closed={closed} />
    </div>
  );
}
