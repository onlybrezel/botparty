'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { PersonDetails } from '@botparty/shared';
import { Field } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { releaseFeatures } from '@/lib/release-features';
import { useAuth } from '@/lib/store';
import { pushToast } from '@/lib/toast';

export const ROLE_LABELS: Record<string, string> = { USER: 'User', MOD: 'Moderator', ADMIN: 'Admin' };
export const showCredits = Object.values(releaseFeatures).some(Boolean);

export function EditUser({
  user,
  onSaved,
  onDeleted,
  onCancel,
}: {
  user: PersonDetails;
  onSaved: () => void;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const { userId, setSession, logout } = useAuth();
  const [form, setForm] = useState({
    username: user.username,
    email: user.email ?? '',
    displayName: user.displayName ?? '',
    password: '',
    role: user.role,
    credits: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (update: Partial<typeof form>) => setForm((current) => ({ ...current, ...update }));

  useEffect(() => {
    if (!showCredits) return;
    let active = true;
    api.users
      .getAdminUsers({ q: user.username })
      .then((rows) => {
        const credits = rows.find((row) => row.id === user.id)?.credits;
        if (active && credits !== undefined) setForm((current) => ({ ...current, credits: String(credits) }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user.id, user.username]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const updated = await api.users.updateAdminUser(user.id, {
        username: form.username.trim(),
        email: form.email.trim(),
        displayName: form.displayName.trim() || null,
        ...(form.password ? { password: form.password } : {}),
        role: form.role,
        ...(showCredits && form.credits ? { credits: Number(form.credits) } : {}),
      });
      if (user.id === userId) {
        setSession({
          username: updated.username,
          displayName: updated.displayName,
          role: updated.role,
        });
      }
      pushToast('User updated.', 'success');
      onSaved();
    } catch (failure) {
      setError(readError(failure, 'Could not save the user.').message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete ${user.username}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api.users.deleteAdminUser(user.id);
      pushToast('User deleted.', 'success');
      if (user.id === userId) {
        logout();
        router.replace('/login');
        return;
      }
      onDeleted();
    } catch (failure) {
      setError(readError(failure, 'Could not delete the user.').message);
      setBusy(false);
    }
  };

  const text = (label: string, key: 'username' | 'email' | 'displayName' | 'password' | 'credits', type = 'text') => (
    <Field label={label}>
      {(props) => (
        <Input
          {...props}
          type={type}
          autoComplete={type === 'password' ? 'new-password' : 'off'}
          value={form[key]}
          onChange={(event) => change({ [key]: event.target.value })}
        />
      )}
    </Field>
  );

  return (
    <form
      onSubmit={(event) => void save(event)}
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {text('Username', 'username')}
        {text('Email', 'email', 'email')}
        {text('Display name', 'displayName')}
        {text('New password', 'password', 'password')}
        <Field label="Role">
          {(props) => (
            <Select
              {...props}
              value={form.role}
              onChange={(event) => change({ role: event.target.value as PersonDetails['role'] })}
            >
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {showCredits ? text('Credits', 'credits', 'number') : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save user
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          className="ml-auto"
          disabled={busy}
          onClick={() => void remove()}
        >
          Delete user
        </Button>
      </div>
    </form>
  );
}
