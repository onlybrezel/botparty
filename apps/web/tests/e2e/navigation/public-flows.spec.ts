import { expect, test } from '../support/fixtures';
import { waitForLoginForm } from '../support/auth';

test('hosting a robot asks guests to create an account', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Host a robot', exact: true })
    .click();
  await expect(page).toHaveURL(/\/login\?/);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { name: /^(Robots|Live now)$/, level: 1 })).toBeVisible();
});

test('search, clear and room navigation are usable', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Search robots').fill('Test Robot');
  await page.getByLabel('Search robots').press('Enter');

  await expect(page).toHaveURL(/\/\?q=Test(?:\+|%20)Robot$/);
  const robotLink = page.getByRole('link', { name: /Test Robot by Administrator/ });
  await expect(robotLink).toBeVisible();
  await robotLink.click();
  await expect(page).toHaveURL(/\/robot\/admin\/test-robot$/);
  await expect(page.getByRole('heading', { name: 'Test Robot' })).toBeVisible();

  await page.goBack();
  await page.getByRole('navigation', { name: 'Tags' }).getByRole('link', { name: 'All' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('documentation and legal footer routes form a complete navigable path', async ({ page }) => {
  for (const old of ['getting-started', 'robot-setup', 'multi-camera', 'obs-whip']) {
    await page.goto(`/docs/${old}`);
    await expect(page).toHaveURL(/\/docs(#obs)?$/);
    await expect(page.getByRole('heading', { name: 'Set up a robot', level: 1 })).toBeVisible();
  }

  const footerRoutes = [
    ['Terms', /\/terms$/],
    ['Privacy', /\/privacy$/],
    ['Imprint', /\/imprint$/],
    ['Cookies', /\/cookies$/],
  ] as const;
  for (const [label, route] of footerRoutes) {
    await page.getByRole('contentinfo').getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(route);
    await expect(page.locator('main')).toBeVisible();
  }
});

test('authentication forms expose validation, reset, and registration paths', async ({ page }) => {
  await page.goto('/login');
  await waitForLoginForm(page);
  await page.getByLabel('Email').fill('not-an-email');
  await page.getByLabel('Password').fill('short');
  await page.getByLabel('Password').blur();
  await expect(page.getByText(/valid email/i)).toBeVisible();

  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await page.getByLabel('Email').fill('viewer@botparty.test');
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByRole('status')).toContainText('If the account exists');

  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.locator('form').getByRole('button', { name: 'Create account' })).toBeDisabled();
});
