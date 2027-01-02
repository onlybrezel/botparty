'use client';

import type { ChangeEvent, FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/store';
import { pushToast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { chipClass } from '@/components/ui/selected';
import { Switch } from '@/components/ui/switch';
import { Dialog } from '@/components/ui/dialog';
import { usePreferences } from '@/lib/preferences';
import { isPhoneApp } from '@/lib/phone-app';
import { loginPath } from '@/lib/next-path';
import { paymentsEnabled } from '@/lib/release-features';
import { ChangePasswordForm } from './change-password-form';
import type { NotificationPreferenceRecord } from '@/lib/api/notifications';

const defaultNotificationPreferences: NotificationPreferenceRecord = {
  inAppEnabled: true,
  browserEnabled: false,
  emailTurn: true,
  emailRobot: true,
  emailFinance: true,
  quietStartMin: null,
  quietEndMin: null,
  timezone: 'UTC',
};

const minutesToTime = (minutes: number | null) => minutes === null
  ? ''
  : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const timeToMinutes = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export default function SettingsPage() {
  const router = useRouter();
  const auth = useAuth();
  const { accessToken, hasHydrated } = auth;
  const {
    theme,
    queuePositionNotifications,
    queueTurnNotifications,
    productAnalyticsEnabled,
    updatePreference,
  } = usePreferences();

  const [displayName, setDisplayName] = useState('');
  const leaving = useRef(false);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exportingData, setExportingData] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported' | 'app'
  >('default');
  const [notificationPreferences, setNotificationPreferences] = useState(defaultNotificationPreferences);

  useEffect(() => {
    if (!hasHydrated) {
      return;
    }

    if (!accessToken) {
      if (!leaving.current) router.replace(loginPath('/settings'));
      return;
    }

    let active = true;

    if (typeof window !== 'undefined') {
      const permission = 'Notification' in window ? Notification.permission : 'unsupported';
      setNotificationPermission(isPhoneApp() ? 'app' : permission);
    }

    api.setToken(accessToken);
    api
      .users.getMe()
      .then((me) => {
        if (!active) return;
        setDisplayName(me.displayName ?? '');
        setAvatarUrl(me.avatarUrl ?? '');
      })
      .catch(() => {
        if (active) {
          pushToast('Failed to load profile.', 'error');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    void api.notifications.preferences().then((preferences) => {
      if (active) {
        setNotificationPreferences(preferences);
      }
    }).catch(() => {
      if (active) {
        pushToast('Failed to load notification settings.', 'error');
      }
    });
    void api.analytics.consent().then(({ productAnalyticsEnabled: enabled }) => {
      if (active) {
        updatePreference('productAnalyticsEnabled', enabled);
      }
    }).catch(() => {
      if (active) {
        pushToast('Failed to load analytics settings.', 'error');
      }
    });

    return () => {
      active = false;
    };
  }, [accessToken, hasHydrated, router, updatePreference]);

  const handleSaveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!accessToken) return;

    setSaving(true);
    try {
      api.setToken(accessToken);
      const me = await api.users.updateMe({
        displayName,
      });

      auth.setSession({ displayName: me.displayName ?? null, role: me.role });
      pushToast('Profile updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !accessToken) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      pushToast('Choose a PNG, JPEG, or WebP image.', 'error');
      return;
    }
    if (file.size > 750 * 1024) {
      pushToast('The image must be 750 KB or smaller.', 'error');
      return;
    }

    setAvatarUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid image'));
        reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
        reader.readAsDataURL(file);
      });
      api.setToken(accessToken);
      const me = await api.users.uploadAvatar(dataUrl);
      setAvatarUrl(me.avatarUrl ?? '');
      pushToast('Profile photo updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to upload profile photo.', 'error');
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleAvatarDelete = async () => {
    if (!accessToken) return;
    setAvatarUploading(true);
    try {
      api.setToken(accessToken);
      await api.users.deleteAvatar();
      setAvatarUrl('');
      pushToast('Profile photo removed.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to remove profile photo.', 'error');
    } finally {
      setAvatarUploading(false);
    }
  };

  const requestNotificationPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotificationPermission('unsupported');
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission === 'granted') {
        const updated = await api.notifications.updatePreferences({ browserEnabled: true });
        setNotificationPreferences(updated);
      }
      pushToast(
        permission === 'granted' ? 'Browser notifications are on.' : 'Browser notifications are off.',
        permission === 'granted' ? 'success' : 'info',
      );
    } catch {
      pushToast('Browser notifications are not available here.', 'error');
    }
  };

  const updateNotifications = async (input: Partial<NotificationPreferenceRecord>) => {
    try {
      const updated = await api.notifications.updatePreferences(input);
      setNotificationPreferences(updated);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not save notification preferences.', 'error');
    }
  };

  const updateAnalyticsConsent = async (enabled: boolean) => {
    try {
      const result = await api.analytics.setConsent(enabled);
      updatePreference('productAnalyticsEnabled', result.productAnalyticsEnabled);
      pushToast(result.productAnalyticsEnabled ? 'Usage data is shared.' : 'Usage data is no longer shared and has been deleted.', 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not save analytics preference.', 'error');
    }
  };

  const handleDeleteAccount = async () => {
    if (!accessToken) {
      return;
    }

    setDeletingAccount(true);
    try {
      api.setToken(accessToken);
      await api.users.deleteMe(deletePassword);
      leaving.current = true;
      auth.logout();
      pushToast('Your account has been deleted.', 'success');
      router.push('/');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the account.');
      setDeletingAccount(false);
    }
  };

  const handleExportData = async () => {
    if (!accessToken) {
      return;
    }

    setExportingData(true);
    try {
      api.setToken(accessToken);
      const payload = await api.users.exportMe(exportPassword);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `botparty-export-${payload.profile.username}-${payload.exportedAt.slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      pushToast('Account export downloaded.', 'success');
      setExportPassword('');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to export account data.', 'error');
    } finally {
      setExportingData(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    if (!accessToken) return;
    if (!window.confirm('Sign out of every browser and device that is currently logged in?')) {
      return;
    }
    setRevokingSessions(true);
    try {
      api.setToken(accessToken);
      await api.auth.logoutAll();
      pushToast('Signed out from all devices.', 'success');
      leaving.current = true;
      auth.logout();
      router.push('/login');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to sign out everywhere.', 'error');
      setRevokingSessions(false);
    }
  };

  if (!hasHydrated || !accessToken) return null;

  const sectionClass = 'border-t border-[var(--border)] py-7';
  const headingClass = 'mb-4 text-[17px] font-bold';
  const setQuietHours = (start: number | null, end: number | null) =>
    void updateNotifications({
      quietStartMin: start,
      quietEndMin: end,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    });

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="mb-6 text-[22px] font-bold leading-tight">Settings</h1>

      <form onSubmit={handleSaveProfile} className="pb-7">
        <h2 className={headingClass}>Profile</h2>
        {loading ? (
          <p className="animate-late text-sm text-[var(--muted-foreground)]">Loading…</p>
        ) : (
          <>
            <Label htmlFor="display-name">Name</Label>
            <div className="mt-2 flex gap-2">
              <Input
                id="display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={64}
                autoComplete="nickname"
              />
              <Button type="submit" disabled={saving} className="h-11">
                {saving ? 'Saving…' : 'Save name'}
              </Button>
            </div>

            <p className="mt-5 text-[15px] font-semibold">Picture</p>
            <div className="mt-2 flex items-center gap-3">
              {avatarUrl && (
                <div
                  className="h-16 w-16 shrink-0 rounded-full border border-[var(--border)] bg-cover bg-center"
                  style={{ backgroundImage: `url(${avatarUrl})` }}
                  aria-label="Your picture"
                  role="img"
                />
              )}
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[var(--control-border)] px-4 text-[15px] font-semibold hover:bg-[var(--muted)] focus-within:ring-2 focus-within:ring-[var(--ring)]">
                {avatarUploading ? 'Uploading…' : 'Choose picture'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={avatarUploading}
                  onChange={(event) => void handleAvatarUpload(event)}
                />
              </label>
              {avatarUrl ? (
                <Button type="button" variant="ghost" onClick={() => void handleAvatarDelete()} disabled={avatarUploading}>
                  Remove
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">PNG, JPEG or WebP, up to 750 KB.</p>
          </>
        )}
      </form>

      <section className={sectionClass}>
        <h2 className={headingClass}>Theme</h2>
        <div className="flex flex-wrap gap-2">
          {(['system', 'dark', 'light'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={chipClass(theme === option)}
              onClick={() => updatePreference('theme', option)}
              aria-pressed={theme === option}
            >
              {option === 'system' ? 'System' : option === 'dark' ? 'Dark' : 'Light'}
            </button>
          ))}
        </div>
      </section>

      <section className={sectionClass}>
        <h2 className={headingClass}>Notifications</h2>
        <div className="space-y-3">
          {notificationPermission === 'denied' || notificationPermission === 'unsupported' ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              Browser notifications are blocked. Allow them in your browser settings.
            </p>
          ) : notificationPermission === 'granted' || notificationPermission === 'app' ? null : (
            <Button type="button" variant="secondary" onClick={() => void requestNotificationPermission()}>
              Turn on browser notifications
            </Button>
          )}
          <Switch
            checked={queuePositionNotifications}
            onChange={(event) => {
              updatePreference('queuePositionNotifications', event.target.checked);
              if (event.target.checked) void updateNotifications({ inAppEnabled: true });
            }}
            label="My place in line changes"
          />
          <Switch
            checked={queueTurnNotifications}
            onChange={(event) => {
              updatePreference('queueTurnNotifications', event.target.checked);
              void updateNotifications({ browserEnabled: event.target.checked && notificationPermission === 'granted' });
            }}
            label="My turn starts"
          />
          <Switch
            checked={notificationPreferences.emailTurn}
            onChange={(event) => void updateNotifications({ emailTurn: event.target.checked })}
            label="Email me when my turn starts"
          />
          <Switch
            checked={notificationPreferences.emailRobot}
            onChange={(event) => void updateNotifications({ emailRobot: event.target.checked })}
            label="Email me when my robot goes offline"
          />
          {paymentsEnabled ? (
            <Switch
              checked={notificationPreferences.emailFinance}
              onChange={(event) => void updateNotifications({ emailFinance: event.target.checked })}
              label="Email me about payments and payouts"
            />
          ) : null}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <label className="text-[15px] font-semibold">
              Quiet from
              <Input
                type="time"
                value={minutesToTime(notificationPreferences.quietStartMin)}
                onChange={(event) => {
                  const start = timeToMinutes(event.target.value);
                  setQuietHours(start, start === null ? null : notificationPreferences.quietEndMin ?? 480);
                }}
                className="mt-2"
              />
            </label>
            <label className="text-[15px] font-semibold">
              Quiet until
              <Input
                type="time"
                value={minutesToTime(notificationPreferences.quietEndMin)}
                onChange={(event) => {
                  const end = timeToMinutes(event.target.value);
                  setQuietHours(end === null ? null : notificationPreferences.quietStartMin ?? 1320, end);
                }}
                className="mt-2"
              />
            </label>
          </div>
        </div>
      </section>

      <section className={sectionClass}>
        <h2 className={headingClass}>Password</h2>
        <ChangePasswordForm />
        <Button
          type="button"
          variant="secondary"
          onClick={() => void handleRevokeAllSessions()}
          disabled={revokingSessions}
          className="mt-5"
        >
          {revokingSessions ? 'Signing out…' : 'Sign out on all devices'}
        </Button>
      </section>

      <section className={sectionClass}>
        <h2 className={headingClass}>Your data</h2>
        <Switch
          checked={productAnalyticsEnabled}
          onChange={(event) => void updateAnalyticsConsent(event.target.checked)}
          label="Share usage data"
          description="Robot views and finished turns, kept for 90 days. Turning this off deletes them."
        />
        <Label htmlFor="export-password" className="mt-5">Your password</Label>
        <div className="mt-2 flex gap-2">
          <Input
            id="export-password"
            type="password"
            autoComplete="current-password"
            value={exportPassword}
            onChange={(event) => setExportPassword(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleExportData()}
            disabled={exportingData || !exportPassword}
            className="h-11"
          >
            {exportingData ? 'Preparing…' : 'Download my data'}
          </Button>
        </div>
      </section>

      <section className={sectionClass}>
        <h2 className="mb-1 text-[17px] font-bold">Delete account</h2>
        <p className="mb-4 text-sm text-[var(--muted-foreground)]">
          This deletes your account and your robots. It cannot be undone.
        </p>
        <Button type="button" variant="destructive" onClick={() => setDeleteDialogOpen(true)}>
          Delete account
        </Button>
      </section>

      <Dialog
        open={deleteDialogOpen}
        onClose={() => {
          if (deletingAccount) return;
          setDeleteDialogOpen(false);
          setDeletePassword('');
          setDeleteError(null);
        }}
        title="Delete account?"
        description="Your account and your robots are deleted. This cannot be undone."
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleDeleteAccount();
          }}
        >
          <Label htmlFor="delete-password">Password</Label>
          <Input
            id="delete-password"
            type="password"
            required
            autoComplete="current-password"
            value={deletePassword}
            onChange={(event) => {
              setDeletePassword(event.target.value);
              setDeleteError(null);
            }}
            className="mt-2"
          />
          {deleteError ? (
            <p role="alert" className="mt-2 text-sm text-[var(--destructive)]">
              {deleteError}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <Button type="submit" variant="destructive" disabled={deletingAccount || !deletePassword}>
              {deletingAccount ? 'Deleting…' : 'Delete account'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeletePassword('');
          setDeleteError(null);
              }}
              disabled={deletingAccount}
            >
              Cancel
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
