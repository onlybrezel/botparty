'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/cookies', label: 'Cookies' },
  { href: '/imprint', label: 'Imprint' },
];

export function SiteFooter() {
  const pathname = usePathname();
  if (pathname.startsWith('/embed/')) return null;

  return (
    <footer className="border-t border-[var(--border)]">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-5 text-sm text-[var(--muted-foreground)] sm:px-6 lg:px-8">
        <p className="font-semibold text-[var(--foreground)]">BotParty</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} prefetch={false} className="transition hover:text-[var(--foreground)]">
              {link.label}
            </Link>
          ))}
        </div>
      </div>
    </footer>
  );
}
