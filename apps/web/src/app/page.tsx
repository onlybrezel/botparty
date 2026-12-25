import type { Metadata } from 'next';
import type { RobotPublic } from '@botparty/shared';
import Image from 'next/image';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { OfflineRobotRefresh } from '@/components/robot-view/offline-robot-refresh';
import { OwnRobotsLoader } from '@/components/own-robots-loader';
import RobotCard, { OfflineRobotRow } from '@/components/robot-card';
import { isRobotPublic, parseJsonArray } from '@/lib/api-response-guards';
import { Button, buttonVariants } from '@/components/ui/button';
import { chipClass } from '@/components/ui/selected';
import { Input } from '@/components/ui/input';
import { loginPath } from '@/lib/next-path';
import { getServerApiUrl } from '@/lib/server-api-url';

export const metadata: Metadata = { alternates: { canonical: '/' } };

type HomeParams = { q?: string; tag?: string };

async function getRobots({ q, tag }: HomeParams): Promise<RobotPublic[] | null> {
  const query = new URLSearchParams({ ...(q ? { q } : {}), ...(tag ? { tag } : {}) });
  try {
    const response = await fetch(`${getServerApiUrl()}/api/v1/robots?${query.toString()}`, {
      cache: 'no-store',
    });
    return response.ok ? parseJsonArray(await response.json(), isRobotPublic) : null;
  } catch {
    return null;
  }
}

const isLive = (robot: RobotPublic) => robot.status === 'ONLINE' || robot.status === 'BUSY';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const q = typeof query['q'] === 'string' ? query['q'].trim() : '';
  const tag = typeof query['tag'] === 'string' ? query['tag'].trim() : '';
  const robots = await getRobots({ q, tag });
  const filtered = Boolean(q || tag);
  const live = robots?.filter(isLive) ?? [];
  const offline = robots?.filter((robot) => !isLive(robot)) ?? [];
  const tags = [...new Set([...(tag ? [tag] : []), ...(robots?.flatMap((robot) => robot.tags) ?? [])])].slice(0, 8);

  const heading = filtered ? `Robots for “${q || tag}”` : live.length > 0 ? 'Live now' : 'Robots';

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 pb-14 pt-6 sm:px-7 sm:pt-7">
      <OfflineRobotRefresh />
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div>
          <h1 className="text-[22px] font-bold leading-tight">{heading}</h1>
          <p className="mt-0.5 text-[15px] text-[var(--muted-foreground)]">
            Pick a robot, wait for your turn and drive it from your browser.
          </p>
        </div>
        <form action="/" method="get" className="flex w-full gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search aria-hidden className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" />
            <Input
              type="search"
              name="q"
              defaultValue={q}
              aria-label="Search robots"
              enterKeyHint="search"
              placeholder="Search robots"
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="secondary" className="hidden h-11 sm:inline-flex">
            Search
          </Button>
        </form>
      </div>

      {filtered || tags.length > 0 ? (
        <nav aria-label="Tags" className="-mx-4 mt-3 flex gap-1 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:-ml-1 sm:flex-wrap sm:px-0">
          <Link href="/" prefetch={false} aria-current={filtered ? undefined : 'page'} className={chipClass(!filtered)}>
            All
          </Link>
          {tags.map((entry) => (
            <Link
              key={entry}
              href={`/?tag=${encodeURIComponent(entry)}`}
              prefetch={false}
              aria-current={entry === tag ? 'page' : undefined}
              className={chipClass(entry === tag)}
            >
              {entry}
            </Link>
          ))}
        </nav>
      ) : null}

      {robots === null ? (
        <div role="alert" className="mt-8">
          <p className="font-semibold">Robots could not be loaded.</p>
          <p className="mt-1 text-[15px] text-[var(--muted-foreground)]">Reload the page in a moment.</p>
        </div>
      ) : robots.length === 0 ? (
        <>
          <p className="mt-8 text-[var(--muted-foreground)]">
            {filtered ? 'No public robots found.' : 'No public robots yet.'}
          </p>
          <OwnRobotsLoader shown={[]} q={q} tag={tag} />
        </>
      ) : (
        <>
          {live.length > 0 ? (
            <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {live.map((robot) => (
                <RobotCard key={robot.id} robot={robot} />
              ))}
            </div>
          ) : filtered ? null : (
            <p className="mt-6 text-[var(--muted-foreground)]">No robot is live right now.</p>
          )}
          <OwnRobotsLoader shown={robots.map(({ id }) => id)} q={q} tag={tag} />
          {offline.length > 0 ? (
            <section className="mt-9">
              <h2 className="text-[17px] font-bold">Offline</h2>
              <ul className="mt-2.5 divide-y divide-[var(--border)] border-t border-[var(--border)]">
                {offline.map((robot) => (
                  <li key={robot.id}>
                    <OfflineRobotRow robot={robot} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {filtered ? null : (
        <section className="mt-10 grid items-center gap-x-8 gap-y-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Link href="/arena" prefetch={false} tabIndex={-1} aria-hidden className="block overflow-hidden rounded-lg">
            <Image src="/arena/preview.webp" alt="" width={1200} height={560} className="h-auto w-full" />
          </Link>
          <div>
            <h2 className="text-[22px] font-bold leading-tight">Robot football</h2>
            <p className="mt-1.5 max-w-prose text-[15px] text-[var(--muted-foreground)]">
              Three against three on a workbench, with boost, power-ups and wrecks, played live with everyone who is here.
              Bots fill the empty places, so there is always a match. No account needed.
            </p>
            <Link href="/arena" prefetch={false} className={buttonVariants({ className: 'mt-4 h-11' })}>
              Go to the arena
            </Link>
          </div>
        </section>
      )}

      <section className="mt-12 flex flex-col gap-4 border-t border-[var(--border)] pt-7 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[17px] font-bold">Host your own robot</h2>
          <p className="text-[15px] text-[var(--muted-foreground)]">
            Connect a Raspberry Pi with a camera and let others drive.
          </p>
        </div>
        <Link
          href={loginPath('/dashboard#new-robot', 'register')}
          prefetch={false}
          className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
        >
          Host a robot
        </Link>
      </section>
    </div>
  );
}
