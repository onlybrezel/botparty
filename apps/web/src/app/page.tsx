import type { Metadata } from 'next';
import type { RobotPublic } from '@botparty/shared';
import Link from 'next/link';
import { Search } from 'lucide-react';
import RobotCard from '@/components/robot-card';
import { isRobotPublic, parseJsonArray } from '@/lib/api-response-guards';
import { loginPath } from '@/lib/next-path';
import { getServerApiUrl } from '@/lib/server-api-url';

export const metadata: Metadata = { alternates: { canonical: '/' } };

type HomeParams = { q?: string; tag?: string };

async function getRobots({ q, tag }: HomeParams): Promise<RobotPublic[] | null> {
  const query = new URLSearchParams({ ...(q ? { q } : {}), ...(tag ? { tag } : {}) });
  try {
    const response = await fetch(`${getServerApiUrl()}/api/v1/robots?${query.toString()}`, {
      next: { revalidate: 10 },
    });
    return response.ok ? parseJsonArray(await response.json(), isRobotPublic) : null;
  } catch {
    return null;
  }
}

const isLive = (robot: RobotPublic) => robot.status === 'ONLINE' || robot.status === 'BUSY';

function RobotGrid({ title, robots }: { title: string; robots: RobotPublic[] }) {
  if (robots.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {robots.map((robot) => (
          <RobotCard key={robot.id} robot={robot} />
        ))}
      </div>
    </section>
  );
}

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
  const tags = [...new Set(robots?.flatMap((robot) => robot.tags) ?? [])].slice(0, 8);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <h1 className="max-w-3xl text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
        Watch and drive real robots.
      </h1>
      <p className="mt-3 max-w-2xl text-base text-[var(--muted-foreground)] sm:text-lg">
        Pick a robot, wait for your turn and drive it from your browser.
      </p>

      <form action="/" method="get" className="mt-6 flex max-w-xl gap-2">
        <div className="relative flex-1">
          <Search aria-hidden className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" />
          <input
            type="search"
            name="q"
            defaultValue={q}
            aria-label="Search robots"
            placeholder="Search robots"
            className="h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-base outline-none transition-colors focus:border-[var(--primary)] sm:text-sm"
          />
        </div>
        <button
          type="submit"
          className="h-11 rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 text-sm font-semibold transition hover:border-[var(--muted-foreground)]"
        >
          Search
        </button>
      </form>

      {filtered ? (
        <p className="mt-4 text-sm text-[var(--muted-foreground)]">
          {robots ? `${robots.length} ${robots.length === 1 ? 'robot' : 'robots'} for “${q || tag}”` : null}{' '}
          <Link href="/" prefetch={false} className="font-medium text-[var(--link)] underline">
            Show all robots
          </Link>
        </p>
      ) : tags.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {tags.map((entry) => (
            <Link
              key={entry}
              href={`/?tag=${encodeURIComponent(entry)}`}
              prefetch={false}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
            >
              {entry}
            </Link>
          ))}
        </div>
      ) : null}

      {robots === null ? (
        <div role="alert" className="mt-8 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
          <p className="font-semibold">Robots could not be loaded.</p>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">Reload the page in a moment.</p>
        </div>
      ) : robots.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-[var(--border)] p-8 text-center text-[var(--muted-foreground)]">
          {filtered ? 'No robots found.' : 'No robots yet. Be the first to host one.'}
        </p>
      ) : (
        <>
          <RobotGrid title="Live now" robots={live} />
          {live.length === 0 && !filtered ? (
            <p className="mt-8 text-[var(--muted-foreground)]">No robot is live right now.</p>
          ) : null}
          <RobotGrid title="Offline" robots={offline} />
        </>
      )}

      <section className="mt-12 flex flex-col gap-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold">Host your own robot</h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Connect a Raspberry Pi with a camera and let others drive.
          </p>
        </div>
        <Link
          href={loginPath('/dashboard#new-robot', 'register')}
          prefetch={false}
          className="rounded-lg bg-[var(--primary)] px-5 py-3 text-center text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-hover)]"
        >
          Host a robot
        </Link>
      </section>
    </div>
  );
}
