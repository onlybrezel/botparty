import { signIn, signOut } from '../support/auth';
import { expect, test } from '../support/fixtures';

test('public desktop pages remain visually stable in light and dark themes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page).toHaveScreenshot('home-desktop-light.png', { fullPage: true });
  await page.goto('/login');
  await expect(page).toHaveScreenshot('login-desktop-light.png', { fullPage: true });
  await page.goto('/reset-password');
  await expect(page).toHaveScreenshot('reset-password-missing-token-light.png', { fullPage: true });

  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page).toHaveScreenshot('home-desktop-dark.png', { fullPage: true });
});

test('mobile navigation and login remain visually stable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await expect(page).toHaveScreenshot('home-mobile-menu-dark.png', { fullPage: true });
  await page.getByRole('button', { name: 'Close navigation menu' }).click();
  await page.goto('/login');
  await expect(page).toHaveScreenshot('login-mobile-dark.png', { fullPage: true });
});

test('owner dashboard and admin console remain visually stable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await signIn(page, 'owner');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Owner Test Robot', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('owner-dashboard-desktop-dark.png', { fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page).toHaveScreenshot('owner-dashboard-mobile-dark.png');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/settings');
  await expect(page).toHaveScreenshot('owner-settings-desktop-dark.png', { fullPage: true });
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(page).toHaveScreenshot('notifications-dialog-desktop-dark.png');
  await page.keyboard.press('Escape');

  await signOut(page);
  await signIn(page, 'admin');
  await page.goto('/mod');
  await page
    .getByRole('navigation', { name: 'Moderation sections' })
    .getByRole('button', { name: 'Robots' })
    .click();
  await expect(page.getByRole('button', { name: 'Edit Owner Test Robot' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('admin-moderation-desktop-dark.png', { fullPage: true });
});

test('empty signed-in dashboard remains visually intentional', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await signIn(page, 'viewer');
  await page.goto('/dashboard');
  await expect(page.getByText('No robots yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('viewer-dashboard-empty-desktop-dark.png', {
    fullPage: true,
  });
});
