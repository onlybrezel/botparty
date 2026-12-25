import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { cookies } from 'next/headers';
import Script from 'next/script';
import './globals.css';
import { defaultLocale } from '@/lib/i18n';
import Nav from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { SiteNotice } from '@/components/site-notice';
import { ThemeController } from '@/components/theme-controller';
import { ToastStack } from '@/components/ui/toast-stack';
import { getNotice } from '@/lib/site';

const figtree = localFont({
  src: './fonts/figtree-latin-wght-normal.woff2',
  weight: '300 900',
  variable: '--font-figtree-latin',
});
// Only loaded when a page contains such letters.
const figtreeExtended = localFont({
  src: './fonts/figtree-latin-ext-wght-normal.woff2',
  weight: '300 900',
  variable: '--font-figtree-extended',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1E00-1E9F, U+20A0-20AB, U+20AD-20C0',
    },
  ],
});

// A per-request CSP nonce is injected by middleware and must also reach the
// framework scripts. Static prerendering would produce nonce-less script tags.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: new URL('https://botparty.live'),
  title: { default: 'BotParty', template: '%s | BotParty' },
  description: 'Pick a robot, wait for your turn and drive it from your browser.',
  keywords: ['robot', 'teleoperation', 'webrtc', 'livekit', 'remote control', 'robotics'],
  icons: {
    icon: [
      { url: '/brand/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/brand/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-48x48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/brand/favicon-32x32.png',
    apple: '/brand/apple-touch-icon.png',
  },
  openGraph: {
    title: 'BotParty',
    description: 'Pick a robot, wait for your turn and drive it from your browser.',
    type: 'website',
    url: 'https://botparty.live',
    siteName: 'BotParty',
    images: [
      {
        url: '/brand/og-default.png',
        width: 1200,
        height: 630,
        alt: 'BotParty robot social preview',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'BotParty',
    description: 'Pick a robot, wait for your turn and drive it from your browser.',
    images: ['/brand/og-default.png'],
  },
  manifest: '/manifest.webmanifest',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [notice, browser] = await Promise.all([getNotice(), cookies()]);
  // Decided here, so a closed notice never flashes up and nothing moves.
  const showNotice = notice && browser.get('bp_notice')?.value !== notice.mark;

  return (
    <html
      lang={defaultLocale}
      className={`${figtree.variable} ${figtreeExtended.variable}`}
      suppressHydrationWarning
    >
      <head>
        <Script id="theme-bootstrap" strategy="beforeInteractive" suppressHydrationWarning>
          {`(() => {
            try {
              const raw = window.localStorage.getItem('botparty.preferences.v2');
              const parsed = raw ? JSON.parse(raw) : null;
              const storedTheme = parsed && typeof parsed === 'object'
                && parsed.state && typeof parsed.state === 'object'
                ? parsed.state.theme
                : null;
              const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
              const theme = storedTheme === 'dark' || storedTheme === 'light'
                ? storedTheme
                : (prefersLight ? 'light' : 'dark');
              const root = document.documentElement;
              const currentTheme = root.classList.contains('light')
                ? 'light'
                : (root.classList.contains('dark') ? 'dark' : null);
              if (currentTheme && currentTheme !== theme) {
                root.classList.replace(currentTheme, theme);
              } else if (!currentTheme) {
                root.classList.add(theme);
              }
              root.dataset['theme'] = theme;
            } catch {
              const root = document.documentElement;
              root.classList.add('dark');
              root.dataset['theme'] = 'dark';
            }
          })();`}
        </Script>
      </head>
      <body className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)] antialiased">
        <a
          href="#main-content"
          className="fixed -top-20 left-4 z-[100] rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white shadow-lg transition-[top] focus:top-4"
        >
          Skip to main content
        </a>
        <noscript>
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            BotParty needs JavaScript for live video, chat, and robot controls.
          </div>
        </noscript>
        <ThemeController />
        <Nav />
        {showNotice ? <SiteNotice {...notice} /> : null}
        <ToastStack />
        <main id="main-content" tabIndex={-1} className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
