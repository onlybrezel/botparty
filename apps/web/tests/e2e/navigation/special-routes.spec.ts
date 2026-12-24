import { monitorBrowserIssues } from '../support/fixtures';
import { expect, test } from '../support/fixtures';

test('password reset and email verification expose complete visible recovery states', async ({
  page,
  browserIssues,
}) => {
  await page.goto('/reset-password');
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await expect(page.getByText('This link is incomplete. Request a new one.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save password' })).toBeDisabled();

  browserIssues.allowHttpError(400, /\/api\/v1\/auth\/reset-password$/);
  await page.goto('/reset-password?token=invalid-e2e-token');
  await page.getByLabel('New password').fill('ReplacementPassword!2026');
  await page.getByLabel('Confirm password').fill('ReplacementPassword!2026');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText(/invalid|expired/i);

  await page.goto('/verify-email');
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await page.getByLabel('Email').fill('viewer@botparty.test');
  await page.getByRole('button', { name: 'Send a new link' }).click();
  await expect(page.getByRole('status')).toContainText(/verification/i);
  await page.locator('main').getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('embedded rooms and unknown routes provide usable browser paths', async ({
  page,
  browserIssues,
}) => {
  await page.goto('/embed/admin/test-robot');
  await expect(page.getByText('Test Robot', { exact: true })).toBeVisible();
  await expect(page.getByText('Test Robot is offline.')).toBeVisible();

  const fullRoomPromise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Open on BotParty' }).click();
  const fullRoom = await fullRoomPromise;
  const fullRoomIssues = monitorBrowserIssues(fullRoom);
  await expect(fullRoom).toHaveURL(/\/robot\/admin\/test-robot$/);
  await expect(fullRoom.getByRole('heading', { name: 'Test Robot' })).toBeVisible();
  fullRoomIssues.assertNoUnexpectedIssues();
  await fullRoom.close();

  browserIssues.allowHttpError(404, /\/route-that-does-not-exist$/);
  await page.goto('/route-that-does-not-exist');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'See robots' }).click();
  await expect(page).toHaveURL(/\/$/);
});
