import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isRobotPublic } from './lib/api-response-guards';
import { buildRobotLookupUrl, canonicalRobotPath } from './lib/robot-route';
import { getServerApiUrl } from './lib/server-api-url';
import { paymentsEnabled, releaseFeatures } from './lib/release-features';

function parseOrigins(raw: string | undefined): string[] {
  const origins = new Set<string>();
  for (const value of raw?.split(',') ?? []) {
    try {
      origins.add(new URL(value.trim()).origin);
    } catch {
      // Invalid optional origins are ignored here and rejected by deployment validation.
    }
  }
  return [...origins];
}

function buildCsp(nonce: string, pathname: string): string {
  const connectOrigins = [
    ...parseOrigins(process.env['NEXT_PUBLIC_API_URL']),
    ...parseOrigins(process.env['NEXT_PUBLIC_WS_URL']),
    ...parseOrigins(process.env['NEXT_PUBLIC_LIVEKIT_URL']),
    ...parseOrigins(process.env['NEXT_PUBLIC_ARENA_WS_URL']),
    ...parseOrigins(process.env['NEXT_PUBLIC_APP_URL']),
    ...parseOrigins(process.env['CSP_EXTRA_CONNECT_ORIGINS']),
  ];
  const imageOrigins = [
    ...parseOrigins(process.env['NEXT_PUBLIC_APP_URL']),
    ...parseOrigins(process.env['THUMBNAIL_PUBLIC_BASE_URL']),
    ...parseOrigins(process.env['CSP_EXTRA_IMG_ORIGINS']),
  ];
  const devConnect = process.env['NODE_ENV'] === 'production' ? [] : ['http:', 'ws:'];
  const devScript = process.env['NODE_ENV'] === 'production' ? [] : ["'unsafe-eval'"];

  return [
    "default-src 'self'",
    "base-uri 'self'",
    pathname.startsWith('/embed/') ? 'frame-ancestors https: http:' : "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${devScript.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${[...new Set(imageOrigins)].join(' ')}`.trim(),
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    `connect-src 'self' ${[...new Set([...connectOrigins, ...devConnect])].join(' ')}`.trim(),
    "manifest-src 'self'",
    'report-uri /api/v1/health/csp-report',
  ].join('; ');
}

export async function proxy(request: NextRequest) {
  const legacyRobot = /^\/robot\/([^/]+)\/?$/.exec(request.nextUrl.pathname);
  const isRouterRequest = request.headers.get('rsc') === '1'
    || request.headers.has('next-router-prefetch');
  if (legacyRobot?.[1] && !isRouterRequest) {
    try {
      const response = await fetch(buildRobotLookupUrl(getServerApiUrl(), {
        username: null, slug: decodeURIComponent(legacyRobot[1]),
      }), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
      const robot: unknown = response.ok ? await response.json() : null;
      if (isRobotPublic(robot)) {
        const canonical = request.nextUrl.clone();
        canonical.pathname = canonicalRobotPath(robot);
        return NextResponse.redirect(canonical, 308);
      }
    } catch {
      // Unknown/private rooms and temporary API failures retain the normal page handling.
    }
  }
  if (request.nextUrl.pathname === '/dashboard/robots/new') {
    const dashboard = request.nextUrl.clone();
    dashboard.pathname = '/dashboard';
    dashboard.hash = 'new-robot';
    return NextResponse.redirect(dashboard, 308);
  }

  if (request.nextUrl.pathname === '/de' || request.nextUrl.pathname.startsWith('/de/')) {
    const canonical = request.nextUrl.clone();
    canonical.pathname = request.nextUrl.pathname.slice(3) || '/';
    return NextResponse.redirect(canonical, 308);
  }

  if (/^\/(explore|explore\/search|leaderboard)\/?$/.test(request.nextUrl.pathname)) {
    const home = request.nextUrl.clone();
    home.pathname = '/';
    home.search = '';
    for (const key of ['q', 'tag']) {
      const value = request.nextUrl.searchParams.get(key);
      if (value) home.searchParams.set(key, value);
    }
    return NextResponse.redirect(home, 308);
  }

  if (
    (request.nextUrl.pathname === '/pricing' && !releaseFeatures.billing)
    || (request.nextUrl.pathname === '/wallet' && !paymentsEnabled)
  ) {
    return NextResponse.redirect(new URL('/', request.url), 307);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, request.nextUrl.pathname);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-botparty-locale', 'en');
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|brand/|.*\\..*).*)',
  ],
};
