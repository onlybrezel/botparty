'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import type { RobotPublic } from '@botparty/shared';
import { entryChoice, isLive, roomHref } from '@/components/dashboard/robot-form';
import { RobotPicture } from '@/components/robot-picture';
import { api, type RobotManaged } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/store';
import { pushToast } from '@/lib/toast';
import { canonicalRobotPath } from '@/lib/robot-route';
import { useVisibilityPolling } from '@/lib/use-visibility-polling';

type Listed = Pick<RobotPublic, 'id' | 'name' | 'description' | 'tags' | 'thumbnailUrl' | 'status'>;

const ACCESS = { EVERYONE: 'Public', LINK: 'Only with the link', PASSWORD: 'Password', PEOPLE: 'Private' };

function matches(robot: Listed, q: string, tag: string) {
  if (tag && !robot.tags.includes(tag)) return false;
  const text = [robot.name, robot.description, ...robot.tags].join('\n').toLowerCase();
  return text.includes(q.toLowerCase());
}

type Props = { shown: readonly string[]; q: string; tag: string };

function RobotRow({ href, robot, by, access }: { href: string; robot: Listed; by?: string; access: string }) {
  return (
    <Link href={href} prefetch={false} className="group flex min-w-0 flex-1 items-center gap-3.5 py-2.5 text-[15px]">
      <span className="h-[42px] w-[72px] shrink-0 overflow-hidden rounded-md">
        <RobotPicture src={robot.thumbnailUrl} name={robot.name} />
      </span>
      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-1.5">
        <span className="block truncate font-semibold group-hover:underline">{robot.name}</span>
        {by ? <span className="block truncate text-[var(--muted-foreground)]">by {by}</span> : null}
      </span>
      <span className="shrink-0 text-[var(--muted-foreground)]">
        {access}, {isLive(robot) ? <span className="font-semibold text-[var(--online)]">live</span> : 'offline'}
      </span>
    </Link>
  );
}

const listClass = 'mt-2.5 divide-y divide-[var(--border)] border-t border-[var(--border)]';

/** Robots the signed-in person sees on the start page, but not everybody. */
export default function OwnRobots({ shown, q, tag }: Props) {
  const { userId } = useAuth();
  const [own, setOwn] = useState<RobotManaged[]>([]);
  const [invited, setInvited] = useState<RobotPublic[]>([]);
  // Without an answer the page stays as it is for everybody else.
  const load = useCallback(async () => {
    await Promise.all([
      api.robots.getMyRobots().then(setOwn, () => undefined),
      api.robots.getInvitedRobots().then(setInvited, () => undefined),
    ]);
  }, []);
  useVisibilityPolling(load, { intervalMs: 30_000, hiddenIntervalMs: null });

  const leave = async (robot: RobotPublic) => {
    if (!userId || !window.confirm(`Leave ${robot.name}? You need a new invite to come back.`)) return;
    try {
      await api.robots.removeAllowedUser(robot.id, userId);
      setInvited((robots) => robots.filter(({ id }) => id !== robot.id));
    } catch {
      pushToast("That didn't work. Try again.", 'error');
    }
  };

  const isShown = (robot: Listed) => !shown.includes(robot.id) && matches(robot, q, tag);
  const hidden = own.filter((robot) => robot.visibility !== 'PUBLIC' && isShown(robot));
  const others = invited.filter(isShown);
  return (
    <>
      {hidden.length > 0 ? (
        <section className="mt-9 animate-fade-in">
          <h2 className="text-[17px] font-bold">Your private robots</h2>
          <ul className={listClass}>
            {hidden.map((robot) => (
              <li key={robot.id}>
                <RobotRow href={roomHref(robot)} robot={robot} access={ACCESS[entryChoice(robot)]} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {others.length > 0 ? (
        <section className="mt-9 animate-fade-in">
          <h2 className="text-[17px] font-bold">Shared with you</h2>
          <ul className={listClass}>
            {others.map((robot) => (
              <li key={robot.id} className="flex items-center gap-2">
                <RobotRow
                  href={canonicalRobotPath(robot)}
                  robot={robot}
                  by={robot.owner.displayName ?? robot.owner.username}
                  access="Invited"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Leave ${robot.name}`}
                  onClick={() => void leave(robot)}
                >
                  Leave
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
