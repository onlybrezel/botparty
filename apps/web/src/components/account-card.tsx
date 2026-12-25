import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';

/** One card in the middle of the page, like the sign-in form. */
export function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-8rem)] px-4 py-10 sm:px-6 sm:py-16 lg:px-8">
      <Card className="mx-auto w-full max-w-md">
        <CardContent className="p-6 sm:p-8">
          <h1 className="text-[22px] font-bold leading-tight">{title}</h1>
          {children}
        </CardContent>
      </Card>
    </div>
  );
}

export function AccountNotice({ tone, children }: { tone: 'success' | 'error' | 'info'; children: ReactNode }) {
  const toneClass = {
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
    error: 'border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-red-700 dark:text-red-300',
    info: 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-sm ${toneClass}`}>
      {children}
    </div>
  );
}

export function SignInLink({ href = '/login' }: { href?: string }) {
  return (
    <p className="mt-6 text-sm">
      <Link href={href} className="inline-flex min-h-11 items-center font-semibold text-[var(--link)] underline">
        Back to sign in
      </Link>
    </p>
  );
}
