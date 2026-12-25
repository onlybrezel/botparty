'use client';

import { useState } from 'react';
import { emailSchema } from '@botparty/shared/schemas/auth';
import { AccountCard, AccountNotice, SignInLink } from '@/components/account-card';
import { Field } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const emailResult = emailSchema.safeParse(email.trim());
  const emailError = touched && !emailResult.success ? emailResult.error.issues[0]?.message ?? 'Invalid email' : null;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!emailResult.success) {
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const result = await api.auth.forgotPassword(email.trim());
      setMessage(result.message);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountCard title="Forgot your password?">
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        Enter your email and we will send you a link to choose a new password.
      </p>
      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <Field label="Email" error={emailError}>
          {(props) => (
            <Input
              {...props}
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          )}
        </Field>
        {error ? <AccountNotice tone="error">{error}</AccountNotice> : null}
        {message ? <AccountNotice tone="success">{message}</AccountNotice> : null}
        <Button type="submit" className="h-11 w-full" disabled={loading || !emailResult.success}>
          {loading ? 'Sending…' : 'Send link'}
        </Button>
      </form>
      <SignInLink />
    </AccountCard>
  );
}
