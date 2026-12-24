import { test, expect } from './support/fixtures';

test('home page lists robots and finds them by name', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Watch and drive real robots.' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Test Robot by Administrator/ })).toBeVisible();
});

test('old explore links lead to the home page', async ({ page }) => {
  await page.goto('/explore');
  await expect(page).toHaveURL(/\/$/);
});

test('an offline robot says so and links to the live robots', async ({ page }) => {
  await page.goto('/robot/test-robot');

  await expect(page.getByRole('heading', { name: 'Test Robot' })).toBeVisible();
  await expect(page.getByText('Test Robot is offline.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See live robots' })).toHaveAttribute('href', '/');
});

test('the menu shows robots and hosting', async ({ page }) => {
  await page.goto('/');

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Robots', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Host a robot', exact: true })).toBeVisible();
});

test('settings page is accessible', async ({ page }) => {
  await page.goto('/settings');

  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email')).toBeVisible();
});
