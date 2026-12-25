'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { LiveRoom, ModerationSummary, RobotPublic, RoomAction } from '@botparty/shared';
import { Section } from '@/components/dashboard/field';
import { RobotPicture } from '@/components/robot-picture';
import { Button } from '@/components/ui/button';
import { Menu } from '@/components/ui/menu';
import { api } from '@/lib/api';
import { ownerApi } from '@/lib/api/owner';
import { askTakeOffline, ListState, smallLink, useAction, useLoad } from './common';
import { MessageDialog } from './message-dialog';
import { goTo, ModLink, PersonLink, type Where } from './where';

const DONE: Record<RoomAction, (name: string) => string> = {
  'end-turn': (name) => `The turn with ${name} has ended.`,
  'clear-line': (name) => `Nobody is waiting for ${name} any more.`,
  stop: (name) => `${name} is stopped.`,
  'release-stop': (name) => `${name} can be driven again.`,
};

/** Rooms stay where they are while the numbers change. New ones are added at the end. */
export function keepOrder(rooms: readonly LiveRoom[], order: readonly string[]) {
  const place = (room: LiveRoom) => {
    const index = order.indexOf(room.robot.id);
    return index < 0 ? order.length : index;
  };
  return [...rooms].sort((a, b) => place(a) - place(b));
}

function useSummary() {
  const order = useRef<string[]>([]);
  const load = useCallback(async () => {
    const summary = await api.moderation.getSummary();
    const rooms = keepOrder(summary.rooms, order.current);
    order.current = rooms.map((room) => room.robot.id);
    return { ...summary, rooms };
  }, []);
  return useLoad(load, 10_000);
}

/** The summary has no pictures, the public list does. Private robots show their initial. */
function usePictures() {
  const [pictures, setPictures] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let active = true;
    api
      .request<RobotPublic[]>('/robots')
      .then((robots) => {
        if (active) setPictures(Object.fromEntries(robots.map((robot) => [robot.id, robot.thumbnailUrl])));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return pictures;
}

function TimeLeft({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(endsAt) - now) / 1000));
  return (
    <span className="tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left
    </span>
  );
}

function Figures({ summary }: { summary: ModerationSummary }) {
  const figures: Array<{ value: number; label: string; to?: Where; alert?: boolean }> = [
    { value: summary.watching, label: 'watching' },
    { value: summary.driving, label: 'driving' },
    {
      value: summary.robotsOnline,
      label: `of ${summary.robots} robots online`,
      to: { view: 'robots', filter: 'live' },
    },
    {
      value: summary.openReports,
      label: summary.openReports === 1 ? 'open report' : 'open reports',
      to: { view: 'reports' },
      alert: summary.openReports > 0,
    },
    { value: summary.newUsersThisWeek, label: 'new users this week', to: { view: 'users' } },
    { value: summary.turnsToday, label: 'turns today' },
  ];
  return (
    <ul aria-label="Right now" className="grid grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-9">
      {figures.map(({ value, label, to, alert }) => {
        const content = (
          <>
            <span
              className={`block text-[22px] font-bold leading-tight tabular-nums ${
                alert ? 'text-red-700 dark:text-red-300' : ''
              }`}
            >
              {value.toLocaleString()}
            </span>
            <span
              className={`block text-sm ${
                to ? 'text-[var(--link)] group-hover:underline' : 'text-[var(--muted-foreground)]'
              }`}
            >
              {label}
            </span>
          </>
        );
        return (
          <li key={label}>
            {to ? (
              <ModLink to={to} className="group block">
                {content}
              </ModLink>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Room({
  room,
  picture,
  busy,
  onAction,
  onMessage,
  onTakeOffline,
}: {
  room: LiveRoom;
  picture: string | null;
  busy: boolean;
  onAction: (action: RoomAction) => void;
  onMessage: () => void;
  onTakeOffline: () => void;
}) {
  const { robot, driver, turnEndsAt, stoppedBy, watching, waiting } = room;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5">
      <div className="flex min-w-0 flex-1 basis-full items-center gap-3.5 md:basis-0">
        <span className="h-[54px] w-24 shrink-0 overflow-hidden rounded-md">
          <RobotPicture src={picture} name={robot.name} />
        </span>
        <div className="min-w-0 text-sm">
          <p className="truncate text-[15px] font-semibold">
            {robot.name}{' '}
            <span className="text-sm font-normal text-[var(--muted-foreground)]">by {robot.ownerUsername}</span>
          </p>
          {stoppedBy ? (
            <p className="mt-0.5 font-semibold text-red-700 dark:text-red-300">
              Emergency stop, pressed by {stoppedBy}
            </p>
          ) : (
            <p className="mt-0.5">
              {driver ? (
                <>
                  <PersonLink person={driver} /> drives
                  {turnEndsAt ? (
                    <>
                      , <TimeLeft endsAt={turnEndsAt} />
                    </>
                  ) : null}
                </>
              ) : (
                'Nobody drives'
              )}
            </p>
          )}
          <p className="mt-0.5 tabular-nums text-[var(--muted-foreground)]">
            {watching} watching, {waiting} waiting
          </p>
        </div>
      </div>
      <div className="flex w-full items-center gap-2 md:w-auto">
        <Link
          href={`/robot/${robot.ownerUsername}/${robot.slug}`}
          aria-label={`Open room of ${robot.name}`}
          className={smallLink}
        >
          Open room
        </Link>
        {stoppedBy ? (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            aria-label={`Allow driving: ${robot.name}`}
            onClick={() => onAction('release-stop')}
          >
            Allow driving
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="text-red-700 dark:text-red-300"
            disabled={busy}
            aria-label={`Emergency stop: ${robot.name}`}
            onClick={() => onAction('stop')}
          >
            Emergency stop
          </Button>
        )}
        <div className="ml-auto">
          <Menu
            label={`More for ${robot.name}`}
            items={[
              { label: 'End turn', disabled: busy || !driver, onSelect: () => onAction('end-turn') },
              { label: 'Clear line', disabled: busy || waiting === 0, onSelect: () => onAction('clear-line') },
              { label: 'Show chat', onSelect: () => goTo({ view: 'chat', robot: robot.id }) },
              { label: 'Message owner', onSelect: onMessage },
              { label: 'Take offline', danger: true, disabled: busy, onSelect: onTakeOffline },
            ]}
          />
        </div>
      </div>
    </li>
  );
}

export function OverviewView() {
  const [state, load] = useSummary();
  const pictures = usePictures();
  const { busy, run } = useAction();
  const [writeTo, setWriteTo] = useState<LiveRoom['robot'] | null>(null);

  const act = ({ robot, waiting }: LiveRoom, action: RoomAction) => {
    if (action === 'clear-line' && !window.confirm(`Remove all ${waiting} waiting for ${robot.name} from the line?`)) {
      return;
    }
    if (action === 'release-stop' && !window.confirm(`Allow driving with ${robot.name} again?`)) return;
    void run(() => api.moderation.runRoomAction(robot.id, action), DONE[action](robot.name), load);
  };

  return (
    <ListState state={state} retry={load} empty="">
      {(summary) => (
        <div className="space-y-6">
          <Figures summary={summary} />
          <Section title="Live rooms">
            {summary.rooms.length === 0 ? (
              <p className="py-2 text-[15px] text-[var(--muted-foreground)]">
                No robot is online. Rooms appear here as soon as one connects.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {summary.rooms.map((room) => (
                  <Room
                    key={room.robot.id}
                    room={room}
                    picture={pictures[room.robot.id] ?? null}
                    busy={busy}
                    onAction={(action) => act(room, action)}
                    onMessage={() => setWriteTo(room.robot)}
                    onTakeOffline={() => {
                      if (!askTakeOffline(room.robot.name)) return;
                      void run(
                        () => ownerApi.takeRobotOffline(room.robot.id),
                        `${room.robot.name} is offline.`,
                        load,
                      );
                    }}
                  />
                ))}
              </ul>
            )}
          </Section>
          {writeTo ? (
            <MessageDialog
              title={`Message the owner of ${writeTo.name}`}
              send={(text) => api.moderation.messageOwner(writeTo.id, text)}
              onClose={() => setWriteTo(null)}
            />
          ) : null}
        </div>
      )}
    </ListState>
  );
}
