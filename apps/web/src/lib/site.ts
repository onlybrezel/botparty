import { createHash } from 'node:crypto';
import type { PublicSite } from '@botparty/shared';
import { getServerApiUrl } from './server-api-url';

const KEEP_MS = 10_000;

let last: { at: number; site: Promise<PublicSite | null> } | null = null;

async function load(): Promise<PublicSite | null> {
  try {
    const response = await fetch(`${getServerApiUrl()}/api/v1/site`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1000),
    });
    return response.ok ? ((await response.json()) as PublicSite) : null;
  } catch {
    return null;
  }
}

/** Null when there is no answer. The pages work without it, and the next try waits as long as after an answer. */
export function getSite(): Promise<PublicSite | null> {
  if (!last || Date.now() - last.at > KEEP_MS) last = { at: Date.now(), site: load() };
  return last.site;
}

/** The current notice. The mark stands for its text, so a new one shows up again after closing. */
export async function getNotice() {
  const notice = (await getSite())?.notice;
  if (!notice?.text || (notice.until && Date.parse(notice.until) <= Date.now())) return null;
  return { text: notice.text, mark: createHash('sha256').update(notice.text).digest('hex').slice(0, 12) };
}
