'use client';

import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { AUTH_SYNC_STORAGE_KEY, useAuth } from '@/lib/store';
import { api } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { paymentsEnabled } from '@/lib/release-features';
import { usePreferences } from '@/lib/preferences';

const NotificationCenter = dynamic(
  () => import('./notification-center').then((module) => module.NotificationCenter),
  { ssr: false },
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
    if (!accountMenuOpen || !accessToken) return;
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
    { href: '/', label: 'Robots', active: pathname === '/' || pathname.startsWith('/robot/') },
    {
      href: signedIn ? '/dashboard#new-robot' : loginPath('/dashboard#new-robot', 'register'),
      label: 'Host a robot',
      active: false,
    },
  ];
  const accountLinks = [
    { href: '/dashboard', label: 'My robots' },
    ...(hasRecordings ? [{ href: '/sessions', label: 'My recordings' }] : []),
    ...(paymentsEnabled
      ? [{ href: '/wallet', label: balance === null ? 'Wallet' : `Wallet · ${balance.toLocaleString()} credits` }]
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

  return (
    <header
      data-site-header
      className="sticky top-0 z-50 border-b border-[var(--border)] bg-[var(--background)]/92 backdrop-blur-md"
    >
      {mounted && accessToken && productAnalyticsEnabled ? <WebVitalsReporter /> : null}
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between px-4 sm:px-6 lg:h-16 lg:px-8">
        <div className="flex h-full items-center gap-6">
          <Link href="/" prefetch={false} className="flex items-center gap-2 text-base font-bold tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-md border border-[var(--border)]">
              <Image
                src="/brand/icon-64.png"
                alt=""
                width={28}
                height={28}
                style={{ width: 28, height: 28 }}
                className="h-7 w-7"
                priority
              />
            </span>
            <span>BotParty</span>
          </Link>

          <nav aria-label="Main" className="hidden h-full items-center gap-1 lg:flex">
            {navLinks.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                prefetch={false}
                aria-current={item.active ? 'page' : undefined}
                className={`flex h-full items-center border-b-2 px-3 text-sm font-medium transition-colors ${
                  item.active
                    ? 'border-[var(--primary)] text-[var(--foreground)]'
                    : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {!mounted ? (
            <div className="h-9 w-20 animate-pulse rounded-lg bg-[var(--muted)]" />
          ) : signedIn && username ? (
            <div className="relative flex items-center gap-2" ref={dropdownRef}>
              <NotificationCenter enabled />
              <button
                ref={userMenuButtonRef}
                type="button"
                aria-label={`Open user menu for ${username}`}
                aria-expanded={dropdownOpen}
                aria-controls="user-navigation"
                onClick={() => setDropdownOpen((open) => !open)}
                className="hidden items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium transition hover:bg-[var(--muted)] lg:flex"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--primary)] text-xs font-bold uppercase text-white">
                  {username[0]}
                </span>
                <span>{username}</span>
                <ChevronDown aria-hidden className="h-4 w-4 text-[var(--muted-foreground)]" />
              </button>

              {dropdownOpen && (
                <div
                  id="user-navigation"
                  className="absolute right-0 top-full mt-2 w-56 rounded-lg border border-[var(--border)] bg-[var(--card)] py-1 shadow-xl shadow-black/25 animate-fade-in"
                >
                  {accountLinks.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      prefetch={false}
                      onClick={() => setDropdownOpen(false)}
                      className="block px-4 py-2.5 text-sm transition hover:bg-[var(--muted)]"
                    >
                      {item.label}
                    </Link>
                  ))}
                  <div className="my-1 border-t border-[var(--border)]" />
                  <button
                    type="button"
                    onClick={signOut}
                    className="block w-full px-4 py-2 text-left text-sm transition hover:bg-[var(--muted)]"
                  >
                    Sign out
                  </button>
                </div>
              )}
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
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)] transition hover:bg-[var(--muted)] lg:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          id="mobile-navigation"
          className="safe-pb max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t border-[var(--border)] bg-[var(--background)] px-4 py-3 shadow-xl shadow-black/20 lg:hidden"
        >
          <nav aria-label="Main" className="divide-y divide-[var(--border)]">
            {[...navLinks, ...(signedIn ? accountLinks : [])].map((item) => (
              <Link
                key={item.label}
                href={item.href}
                prefetch={false}
                onClick={() => setMenuOpen(false)}
                className="block px-1 py-3 text-sm font-medium"
              >
                {item.label}
              </Link>
            ))}
            {signedIn ? (
              <button type="button" onClick={signOut} className="block w-full px-1 py-3 text-left text-sm font-medium">
                Sign out
              </button>
            ) : null}
          </nav>
        </div>
      )}
    </header>
  );
}
