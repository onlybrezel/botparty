const STORAGE_KEY = 'botparty.next.v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Returns the path only when it stays on this site. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || /[\\\s]/.test(value)) return null;
  try {
    const base = 'https://botparty.invalid';
    const url = new URL(value, base);
    if (url.origin !== base || url.pathname.startsWith('//')) return null;
    if (url.pathname === '/login' || url.pathname === '/verify-email') return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function loginPath(next: string, mode?: 'register') {
  const params = new URLSearchParams({ ...(mode ? { mode } : {}), next });
  return `/login?${params.toString()}`;
}

/** The confirmation mail opens in a new tab, so the target has to survive outside the URL. */
export function rememberNextPath(next: string | null) {
  try {
    if (next) window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ next, at: Date.now() }));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage the visitor simply lands on the start page.
  }
}

export function readRememberedNextPath(): string | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null || !('next' in stored) || !('at' in stored)) return null;
    if (typeof stored.next !== 'string' || typeof stored.at !== 'number') return null;
    return Date.now() - stored.at < MAX_AGE_MS ? safeNextPath(stored.next) : null;
  } catch {
    return null;
  }
}
