'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { pushToast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function ChangePasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.auth.changePassword(current, next);
      setCurrent('');
      setNext('');
      pushToast('Password changed.', 'success');
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 401 || err.status === 403)
          ? 'The current password is wrong.'
          : err instanceof Error ? err.message : 'The password could not be changed. Try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="current-password">Current password</Label>
        <Input
          id="current-password"
          type="password"
          required
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          className="mt-2"
        />
      </div>
      <div>
        <Label htmlFor="new-password">New password</Label>
        <Input
          id="new-password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={next}
          onChange={(event) => setNext(event.target.value)}
          className="mt-2"
        />
        <p className="mt-1 text-xs text-[var(--muted-foreground)]">At least 8 characters.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-[var(--destructive)]">{error}</p> : null}
      <Button type="submit" disabled={saving || !current || next.length < 8}>
        {saving ? 'Saving…' : 'Change password'}
      </Button>
    </form>
  );
}
