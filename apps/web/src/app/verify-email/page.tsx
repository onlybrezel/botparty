'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loginPath, readRememberedNextPath } from '@/lib/next-path';

type VerifyState = 'idle' | 'verifying' | 'success' | 'error';

export default function VerifyEmailPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const initialEmail = searchParams.get('email')?.trim() ?? '';

  const intro = searchParams.get('confirm')
    ? 'Please confirm your email first. We sent you a new link.'
    : initialEmail && searchParams.get('sent')
      ? `We sent a link to ${initialEmail}. Open it to finish.`
      : 'Enter your email and we will send you a new link.';
  const [signInPath, setSignInPath] = useState('/login');

  const [state, setState] = useState<VerifyState>(token ? 'verifying' : 'idle');
  const [message, setMessage] = useState<string | null>(null);
  const [email, setEmail] = useState(initialEmail);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const next = readRememberedNextPath();
    if (next) setSignInPath(loginPath(next));
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }

    let active = true;
    setState('verifying');
    setMessage(null);

    api.auth.verifyEmail(token)
      .then(() => {
        if (!active) {
          return;
        }
        setState('success');
        setMessage('Your email is confirmed. You can sign in now.');
      })
      .catch((error) => {
        if (!active) {
          return;
        }
        setState('error');
        setMessage(error instanceof Error ? error.message : 'This link is invalid or has expired.');
      });

    return () => {
      active = false;
    };
  }, [token]);

  const heading = useMemo(() => {
    if (state === 'verifying') return 'Checking your link…';
    if (state === 'success') return 'Email confirmed';
    if (state === 'error') return 'This link no longer works';
    return 'Confirm your email';
  }, [state]);

  const handleResend = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    setMessage(null);

    try {
      const result = await api.auth.resendVerificationEmail(email);
      setState('idle');
      setMessage(result.message);
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? error.message : 'The link could not be sent. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-xl items-start px-4 py-12">
      <Card className="w-full border-[var(--border)] bg-[var(--card)]">
        <CardContent className="p-6 sm:p-8">
          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">{heading}</h1>
            {state === 'idle' && !message ? (
              <p className="mt-2 text-sm text-[var(--muted-foreground)]">{intro}</p>
            ) : null}
          </div>

          {message ? (
            <div
              role={state === 'error' ? 'alert' : 'status'}
              className={`mb-5 rounded-xl border px-4 py-3 text-sm ${
                state === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : state === 'error'
                    ? 'border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-[var(--destructive)]'
                    : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]'
              }`}
            >
              {message}
            </div>
          ) : null}

          {state === 'verifying' ? null : state === 'success' ? (
            <div className="flex flex-wrap gap-3">
              <Link href={signInPath} className={buttonVariants({ variant: 'default' })}>
                Sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={handleResend} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="verify-email-address">Email</Label>
                <Input
                  id="verify-email-address"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={sending}>
                  {sending ? 'Sending…' : 'Send a new link'}
                </Button>
                <Link href={signInPath} className={buttonVariants({ variant: 'secondary' })}>
                  Sign in
                </Link>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
