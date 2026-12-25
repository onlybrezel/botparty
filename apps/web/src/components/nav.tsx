'use client';

import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { AUTH_SYNC_STORAGE_KEY, useAuth } from '@/lib/store';
import { api } from '@/lib/api';
import { fadeAway } from '@/lib/fade-away';
import { HoverLink } from './hover-link';
import { loginPath } from '@/lib/next-path';
import { paymentsEnabled, recordingEnabled } from '@/lib/release-features';
import { usePreferences } from '@/lib/preferences';

const NotificationCenter = dynamic(
  () => import('./notification-center').then((module) => module.NotificationCenter),
  { ssr: false, loading: () => <span className="h-11 w-11" /> },
);
const WebVitalsReporter = dynamic(
  () => import('./web-vitals-reporter').then((module) => module.WebVitalsReporter),
  { ssr: false },
);

export default function Nav() {
  const pathname = usePathname();
  const { accessToken, username, logout, role, syncLogout } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [hasRecordings, setHasRecordings] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const userMenuButtonRef = useRef<HTMLButtonElement>(null);
  const productAnalyticsEnabled = usePreferences((state) => state.productAnalyticsEnabled);
  const updatePreference = usePreferences((state) => state.updatePreference);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [dropdownOpen]);

  useEffect(() => {
    let cancelled = false;
    let bootstrapController = new AbortController();
    const cancelPendingBootstrap = () => {
      cancelled = true;
      bootstrapController.abort();
    };
    window.addEventListener('pagehide', cancelPendingBootstrap);

    const bootstrap = async () => {
      const signal = bootstrapController.signal;
      api.syncTokenFromStore();
      const restored = await api.restoreSession(signal).catch(() => false);
      if (cancelled || signal.aborted) return;
      if (restored) {
        // Analytics is opt-in. If consent cannot be restored, keep tracking
        // disabled until the settings page can load the authoritative value.
        const consent = await api.analytics.consent().catch(() => null);
        if (cancelled || signal.aborted) return;
        updatePreference('productAnalyticsEnabled', Boolean(consent?.productAnalyticsEnabled));
      }
      if (!cancelled && !signal.aborted) {
        setMounted(true);
      }
    };

    const resumeBootstrap = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      cancelled = false;
      bootstrapController = new AbortController();
      void bootstrap();
    };
    window.addEventListener('pageshow', resumeBootstrap);
    void bootstrap();

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', cancelPendingBootstrap);
      window.removeEventListener('pageshow', resumeBootstrap);
    };
  }, [updatePreference]);

  useEffect(() => {
    setMenuOpen(false);
    setDropdownOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_SYNC_STORAGE_KEY || !event.newValue) {
        return;
      }

      try {
        const payload: unknown = JSON.parse(event.newValue);
        if (typeof payload === 'object' && payload !== null && 'type' in payload && payload.type === 'logout') {
          api.setToken(null);
          syncLogout();
        }
      } catch {
        // Ignore malformed cross-tab auth sync payloads.
      }
    };

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [syncLogout]);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen && !dropdownOpen) return;

    const closeOpenMenu = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();

      if (dropdownOpen) {
        setDropdownOpen(false);
        userMenuButtonRef.current?.focus();
      }
      if (menuOpen) {
        setMenuOpen(false);
        mobileMenuButtonRef.current?.focus();
      }
    };

    document.addEventListener('keydown', closeOpenMenu);
    return () => document.removeEventListener('keydown', closeOpenMenu);
  }, [dropdownOpen, menuOpen]);

  useEffect(() => {
    if (!paymentsEnabled || !mounted || !accessToken) {
      setBalance(null);
      return;
    }
    let cancelled = false;
    const cancelPendingRequest = () => {
      cancelled = true;
    };
    window.addEventListener('pagehide', cancelPendingRequest);
    const load = () => {
      api.wallet
        .me()
        .then((res) => {
          if (!cancelled) setBalance(res.balance);
        })
        .catch(() => {
          if (!cancelled) {
            setBalance(null);
          }
        });
    };
    load();
    const onFocus = () => load();
    const onWalletUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ balance?: number }>).detail;
      if (detail && typeof detail.balance === 'number') {
        if (!cancelled) setBalance(detail.balance);
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('botparty:wallet-update', onWalletUpdate as EventListener);
    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', cancelPendingRequest);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('botparty:wallet-update', onWalletUpdate as EventListener);
    };
  }, [accessToken, mounted, pathname]);

  const accountMenuOpen = menuOpen || dropdownOpen;
  useEffect(() => {
    if (!recordingEnabled || !accountMenuOpen || !accessToken) return;
    let cancelled = false;
    void api.sessions
      .getMySessions()
      .then((sessions) => {
        if (!cancelled) setHasRecordings(sessions.some((session) => (session._count?.recordings ?? 0) > 0));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accessToken, accountMenuOpen]);

  if (pathname.startsWith('/embed/')) return null;

  const signedIn = mounted && Boolean(accessToken) && Boolean(username);
  const isStaff = role === 'ADMIN' || role === 'MOD';
  const navLinks = [
    { href: '/', label: 'Robots', active: pathname === '/' },
    { href: '/arena', label: 'Arena', active: pathname === '/arena' },
    signedIn
      ? { href: '/dashboard', label: 'My robots', active: pathname.startsWith('/dashboard') }
      : { href: loginPath('/dashboard#new-robot', 'register'), label: 'Host a robot', active: false },
    { href: '/docs', label: 'Help', active: pathname === '/docs' },
  ];
  const accountLinks = [
    ...(hasRecordings ? [{ href: '/sessions', label: 'My recordings' }] : []),
    ...(paymentsEnabled
      ? [{ href: '/wallet', label: balance === null ? 'Wallet' : `Wallet (${balance.toLocaleString()} credits)` }]
      : []),
    ...(isStaff ? [{ href: '/mod', label: 'Moderation' }, { href: '/status', label: 'Status' }] : []),
    { href: '/settings', label: 'Settings' },
  ];
  const signOut = () => {
    void api.auth.logout().catch((error: unknown) => {
      console.error('Server logout failed; clearing the local session', error);
    }).finally(() => {
      api.setToken(null);
      logout();
      setDropdownOpen(false);
      setMenuOpen(false);
    });
  };
  const signInClass =
    'rounded-lg bg-[var(--primary)] px-4 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-[var(--primary-hover)]';

  const webVitals = mounted && accessToken && productAnalyticsEnabled ? <WebVitalsReporter /> : null;
  // On phones the room has only its own header, so the video and the controls fit on the screen.
  const inRoom = pathname.startsWith('/robot/');

  return (
    <header
      data-site-header
      className={`sticky top-0 z-50 border-b border-[var(--border)] bg-[var(--background)] ${inRoom ? 'max-lg:hidden' : ''}`}
    >
      {webVitals}
      <div className={`mx-auto flex h-14 w-full items-center justify-between px-4 sm:px-7 lg:h-[60px] ${inRoom ? '' : 'max-w-[90rem]'}`}>
        <div className="flex h-full items-center gap-6">
          <Link href="/" prefetch={false} className="flex items-center gap-2 text-[17px] font-bold">
            <Image src="/brand/icon-64.png" alt="" width={30} height={30} className="h-[30px] w-[30px] rounded-md" priority />
            <span>BotParty</span>
          </Link>

          <nav aria-label="Main" className="hidden h-full items-center gap-1 lg:flex">
            {navLinks.map((item) => (
              <HoverLink
                key={item.label}
                href={item.href}
                aria-current={item.active ? 'page' : undefined}
                className={`flex h-full items-center px-3 text-[15px] transition-colors ${
                  item.active
                    ? 'font-semibold text-[var(--foreground)]'
                    : 'font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {item.label}
              </HoverLink>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {!mounted ? (
            <div className="h-9 w-20 animate-pulse rounded-lg bg-[var(--muted)]" />
          ) : signedIn && username ? (
            <div className="flex animate-fade-in items-center gap-2" onClickCapture={() => setMenuOpen(false)}>
              <NotificationCenter enabled />
              <div className="relative hidden lg:block" ref={dropdownRef}>
                <button
                  ref={userMenuButtonRef}
                  type="button"
                  aria-label={`Open user menu for ${username}`}
                  aria-expanded={dropdownOpen}
                  aria-controls="user-navigation"
                  onClick={() => setDropdownOpen((open) => !open)}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--muted)] aria-expanded:bg-[var(--muted)]"
                >
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--secondary)] text-sm font-bold uppercase text-[var(--secondary-foreground)]">
                    {username[0]}
                  </span>
                  <span>{username}</span>
                  <ChevronDown
                    aria-hidden
                    className={`h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {dropdownOpen && (
                  <div
                    ref={fadeAway}
                    id="user-navigation"
                    className="animate-panel absolute right-0 top-full mt-3.5 w-56 origin-top-right rounded-xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-xl shadow-black/20"
                  >
                    {accountLinks.map((item) => (
                      <HoverLink
                        key={item.href}
                        href={item.href}
                        onClick={() => setDropdownOpen(false)}
                        className="block rounded-lg px-3 py-2.5 text-[15px] transition-colors hover:bg-[var(--muted)]"
                      >
                        {item.label}
                      </HoverLink>
                    ))}
                    <div className="mx-3 my-1.5 border-t border-[var(--border)]" />
                    <button
                      type="button"
                      onClick={signOut}
                      className="block w-full rounded-lg px-3 py-2 text-left text-[15px] transition-colors hover:bg-[var(--muted)]"
                    >
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <Link href="/login" prefetch={false} className={signInClass}>
              Sign in
            </Link>
          )}
          <button
            ref={mobileMenuButtonRef}
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMenuOpen((open) => !open)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] lg:hidden"
          >
            {menuOpen ? <X key="close" className="h-5 w-5 animate-fade-in" /> : <Menu key="open" className="h-5 w-5 animate-fade-in" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div ref={fadeAway} className="absolute inset-x-0 top-full h-[calc(100dvh-3.5rem)] lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-black/50" onClick={() => setMenuOpen(false)} />
          <nav
            id="mobile-navigation"
            aria-label="Main"
            className="safe-pb animate-panel relative max-h-full origin-top divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-b-xl bg-[var(--background)] px-4 pt-1 shadow-xl shadow-black/20"
          >
            {[...navLinks, ...(signedIn ? accountLinks : [])].map((item) => (
              <HoverLink
                key={item.label}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="block px-1 py-3.5 text-base font-medium"
              >
                {item.label}
              </HoverLink>
            ))}
            {signedIn ? (
              <button type="button" onClick={signOut} className="block w-full px-1 py-3.5 text-left text-base font-medium">
                Sign out
              </button>
            ) : null}
          </nav>
        </div>
      )}
    </header>
  );
}
