import { signIn } from '../support/auth';
import { expect, test } from '../support/fixtures';

test('my recordings lists only turns that were recorded', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/sessions');

  await expect(page.getByRole('heading', { name: 'My recordings' })).toBeVisible();
  await expect(page.getByText('No recordings yet.')).toBeVisible();
});

test('notifications open, close with Escape and restore focus', async ({ page }) => {
  // Nobody writes to this account in the other tests.
  await signIn(page, 'moderator');

  const notifications = page.getByRole('button', { name: 'Notifications' });
  await notifications.click();
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible();
  await expect(page.getByText('No notifications yet.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toHaveCount(0);
  await expect(notifications).toBeFocused();
});

test('appearance, usage data and notification preferences can be changed and restored', async ({
  page,
}) => {
  await signIn(page, 'viewer');
  // Before the page loads: it reads the permission only once.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', {
      configurable: true,
      get: () => 'default',
    });
    Object.defineProperty(Notification, 'requestPermission', {
      configurable: true,
      value: async () => 'granted' as NotificationPermission,
    });
  });
  await page.goto('/settings');

  await page.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveClass(/light/);
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'System' }).click();

  for (const label of [
    'My place in line changes',
    'My turn starts',
    'Email me when my turn starts',
    'Email me when my robot goes offline',
  ]) {
    const preference = page.getByRole('checkbox', { name: label, exact: true });
    const initialValue = await preference.isChecked();
    await page.getByText(label, { exact: true }).click();
    await expect(preference).toBeChecked({ checked: !initialValue });
    await page.getByText(label, { exact: true }).click();
    await expect(preference).toBeChecked({ checked: initialValue });
  }

  await page.getByLabel('Quiet from').fill('22:00');
  await expect(page.getByLabel('Quiet from')).toHaveValue('22:00');
  await page.getByLabel('Quiet until').fill('08:00');
  await expect(page.getByLabel('Quiet until')).toHaveValue('08:00');
  await page.getByLabel('Quiet from').fill('');
  await expect(page.getByLabel('Quiet from')).toHaveValue('');

  await page.getByRole('button', { name: 'Turn on browser notifications' }).click();
  await expect(page.getByRole('button', { name: 'Turn on browser notifications' })).toHaveCount(0);
  await expect(
    page.locator('[role="status"]').filter({ hasText: 'Browser notifications are on.' }),
  ).toBeVisible();

  const analytics = page.getByRole('checkbox', { name: 'Share usage data' });
  if (!(await analytics.isChecked())) {
    await page.getByText('Share usage data', { exact: true }).click();
  }
  await expect(
    page.locator('[role="status"]').filter({ hasText: 'Usage data is shared.' }),
  ).toBeVisible();
  await page.getByText('Share usage data', { exact: true }).click();
  await expect(
    page.locator('[role="status"]').filter({ hasText: 'Usage data is no longer shared' }),
  ).toBeVisible();
});

test('sign out of all devices revokes the visible browser session', async ({ page }) => {
  await signIn(page, 'viewer');
  // The bell loads a moment after the page; its request must not run into the sign-out.
  const notifications = page.waitForResponse(/\/api\/v1\/notifications$/);
  await page.goto('/settings');
  await notifications;
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Sign out of every browser and device');
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Sign out on all devices' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
  // Let Firefox finish the login page's legal-link prefetches before the
  // browser context is closed by the test runner.
  await page.waitForLoadState('networkidle');
});
