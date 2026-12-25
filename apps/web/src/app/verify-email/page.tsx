'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AccountCard, AccountNotice, SignInLink } from '@/components/account-card';
import { Field } from '@/components/dashboard/field';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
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
    <AccountCard title={heading}>
      {state === 'idle' && !message ? (
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">{intro}</p>
      ) : null}
      {message ? (
        <div className="mt-6">
          <AccountNotice tone={state === 'success' || state === 'error' ? state : 'info'}>{message}</AccountNotice>
        </div>
      ) : null}
      {state === 'verifying' ? null : state === 'success' ? (
        <Link href={signInPath} className={buttonVariants({ className: 'mt-6 h-11 w-full' })}>
          Sign in
        </Link>
      ) : (
        <>
          <form onSubmit={handleResend} className="mt-6 space-y-4">
            <Field label="Email">
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
            </Field>
            <Button type="submit" className="h-11 w-full" disabled={sending}>
              {sending ? 'Sending…' : 'Send a new link'}
            </Button>
          </form>
          <SignInLink href={signInPath} />
        </>
      )}
    </AccountCard>
  );
}
