'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { passwordSchema } from '@botparty/shared/schemas/auth';
import { AccountCard, AccountNotice, SignInLink } from '@/components/account-card';
import { Field } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

export default function ResetPasswordPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryToken = searchParams.get('token') ?? '';
  const [fragmentToken, setFragmentToken] = useState('');
  const token = useMemo(() => (fragmentToken || queryToken).trim(), [fragmentToken, queryToken]);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [touched, setTouched] = useState<{ password?: boolean; confirmPassword?: boolean }>({});
  const passwordResult = passwordSchema.safeParse(password);
  const passwordError =
    touched.password && !passwordResult.success
      ? passwordResult.error.issues[0]?.message ?? 'Password must be at least 8 characters'
      : null;
  const confirmError =
    touched.confirmPassword && password !== confirmPassword ? 'Passwords do not match' : null;
  const canSubmit = Boolean(token) && passwordResult.success && password === confirmPassword && !loading;

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const params = new URLSearchParams(hash);
    const tokenFromHash = params.get('token')?.trim() ?? '';
    if (tokenFromHash) {
      setFragmentToken(tokenFromHash);
    }
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched({ password: true, confirmPassword: true });

    if (!token) {
      setError('Missing password reset token');
      return;
    }

    if (!passwordResult.success) {
      setError(passwordResult.error.issues[0]?.message ?? 'Password must be at least 8 characters');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const result = await api.auth.resetPassword(token, password);
      setMessage(result.message);
      window.setTimeout(() => router.push('/login?reset=success'), 1200);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The password could not be saved. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountCard title="Choose a new password">
      {token ? null : (
        <p className="mt-2 text-sm text-red-700 dark:text-red-300">
          This link is incomplete.{' '}
          <Link href="/forgot-password" className="underline">
            Request a new one.
          </Link>
        </p>
      )}
      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <Field label="New password" error={passwordError} hint="Use at least 8 characters.">
          {(props) => (
            <Input
              {...props}
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, password: true }))}
            />
          )}
        </Field>
        <Field label="Confirm password" error={confirmError}>
          {(props) => (
            <Input
              {...props}
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, confirmPassword: true }))}
            />
          )}
        </Field>
        {error ? <AccountNotice tone="error">{error}</AccountNotice> : null}
        {message ? <AccountNotice tone="success">{message}</AccountNotice> : null}
        <Button type="submit" className="h-11 w-full" disabled={!canSubmit}>
          {loading ? 'Saving…' : 'Save password'}
        </Button>
      </form>
      <SignInLink />
    </AccountCard>
  );
}
