'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Field, Section } from '@/components/dashboard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { readError } from '@/lib/api/owner';
import { releaseFeatures } from '@/lib/release-features';
import { useAuth } from '@/lib/store';
import { pushToast } from '@/lib/toast';

type StaffUser = Awaited<ReturnType<typeof api.users.getAdminUsers>>[number];

const ROLE_LABELS: Record<string, string> = { USER: 'User', MOD: 'Moderator', ADMIN: 'Admin' };
const showCredits = Object.values(releaseFeatures).some(Boolean);

function EditUser({
  user,
  onSaved,
  onDeleted,
  onCancel,
}: {
  user: StaffUser;
  onSaved: (user: StaffUser) => void;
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
    role: user.role as StaffUser['role'],
    isActive: user.isActive,
    credits: String(user.credits ?? 0),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (update: Partial<typeof form>) => setForm((current) => ({ ...current, ...update }));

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
        isActive: form.isActive,
        ...(showCredits ? { credits: Number(form.credits) } : {}),
      });
      if (user.id === userId) {
        setSession({
          username: updated.username,
          displayName: updated.displayName,
          role: updated.role,
        });
      }
      pushToast('User updated.', 'success');
      onSaved({ ...user, ...updated });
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
      className="mb-3 space-y-4 rounded-lg bg-[var(--background)] p-4"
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
              onChange={(event) => change({ role: event.target.value as StaffUser['role'] })}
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
      <Switch
        label="Account active"
        checked={form.isActive}
        onChange={(event) => change({ isActive: event.target.checked })}
      />
      <p className="text-xs text-[var(--muted-foreground)]">
        Last sign-in: {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'never'}
      </p>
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

export function UsersView({ isAdmin }: { isAdmin: boolean }) {
  const [users, setUsers] = useState<StaffUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async (search: string, isCurrent: () => boolean) => {
    try {
      const rows = await api.users.getAdminUsers({ ...(search ? { q: search } : {}), limit: 120 });
      if (!isCurrent()) return;
      setUsers(rows);
      setError(null);
    } catch (failure) {
      if (isCurrent()) setError(readError(failure, 'Could not load the users.').message);
    }
  }, []);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => void load(query.trim(), () => current), query ? 300 : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [load, query]);

  return (
    <Section title="Users">
      <Input
        type="search"
        aria-label="Search users"
        placeholder="Search by name or email"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      {users?.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">No users found.</p>
      ) : null}
      <ul className="divide-y divide-[var(--border)]">
        {(users ?? []).map((user) => (
          <li key={user.id}>
            <button
              type="button"
              disabled={!isAdmin}
              aria-expanded={isAdmin ? editing === user.id : undefined}
              onClick={() => setEditing(editing === user.id ? null : user.id)}
              className={`flex w-full flex-wrap items-center gap-x-4 gap-y-1 py-3 text-left text-sm ${
                user.isActive ? '' : 'text-[var(--muted-foreground)]'
              }`}
            >
              <span className="min-w-0 flex-1 basis-40 truncate font-semibold">
                {user.displayName ?? user.username}
              </span>
              <span className="min-w-0 basis-56 truncate text-[var(--muted-foreground)]">
                {user.email ?? `@${user.username}`}
              </span>
              {showCredits && isAdmin ? <span>{user.credits ?? 0} credits</span> : null}
              {user.isActive ? null : <Badge tone="warning">Deactivated</Badge>}
              <span className="w-20">{ROLE_LABELS[user.role] ?? user.role}</span>
            </button>
            {editing === user.id && isAdmin ? (
              <EditUser
                user={user}
                onCancel={() => setEditing(null)}
                onSaved={(saved) => {
                  setUsers((current) =>
                    (current ?? []).map((entry) => (entry.id === saved.id ? saved : entry)),
                  );
                  setEditing(null);
                }}
                onDeleted={() => {
                  setUsers((current) => (current ?? []).filter((entry) => entry.id !== user.id));
                  setEditing(null);
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
