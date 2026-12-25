import { signIn } from '../support/auth';
import { expect, test } from '../support/fixtures';

test('moderators see reports, robots and users without admin controls', async ({ page }) => {
  await signIn(page, 'moderator');
  await page.goto('/mod');
  await expect(page.getByRole('heading', { name: 'Moderation', level: 1 })).toBeVisible();

  const sections = page.getByRole('navigation', { name: 'Moderation sections' });
  await expect(sections.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Live rooms' })).toBeVisible();
  await expect(sections.getByRole('button', { name: 'System' })).toHaveCount(0);

  await sections.getByRole('button', { name: 'Robots' }).click();
  await page.getByLabel('Search robots').fill('Owner Test Robot');
  await expect(page.getByRole('button', { name: 'Take offline: Owner Test Robot' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Owner Test Robot' })).toHaveCount(0);

  await sections.getByRole('button', { name: 'Users' }).click();
  await page.getByLabel('Search users').fill('e2e_viewer');
  const viewerRow = page.getByRole('button', { name: /@e2e_viewer User$/ });
  await viewerRow.click();
  await expect(page.getByRole('heading', { name: 'Bans and timeouts' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit account' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);
  await expect(page.getByText('viewer@botparty.test')).toHaveCount(0);

  // The person stays open after a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Bans and timeouts' })).toBeVisible();

  await sections.getByRole('button', { name: 'Log' }).click();
  await expect(sections.getByRole('button', { name: 'Log' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('administrators can use every staff section and edit a test account through the UI', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await page.goto('/mod');
  const sections = page.getByRole('navigation', { name: 'Moderation sections' });

  await sections.getByRole('button', { name: 'System' }).click();
  await expect(page.getByRole('heading', { name: 'Status' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  // Recording is off unless the server switches it on.
  await expect(page.getByRole('heading', { name: 'Recordings' })).toHaveCount(0);

  await sections.getByRole('button', { name: 'Robots' }).click();
  await expect(page.getByRole('button', { name: 'Edit Owner Test Robot' })).toBeVisible();

  await sections.getByRole('button', { name: 'Users' }).click();
  for (const [current, next] of [
    ['Dana Disabled', 'Dana Edited'],
    ['Dana Edited', 'Dana Disabled'],
  ] as const) {
    await page.getByLabel('Search users').fill('e2e_disabled');
    // The list moves when the result arrives, a click before that can miss.
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
    await page
      .getByRole('button', { name: new RegExp(`${current}.*disabled@botparty\\.test`) })
      .click();
    await page.getByRole('button', { name: 'Edit account' }).click();
    await page.getByLabel('Display name').fill(next);
    await page.getByRole('button', { name: 'Save user' }).click();
    await expect(page.getByRole('heading', { name: next })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save user' })).toHaveCount(0);
    await page.getByRole('link', { name: 'All users' }).click();
  }

  await page.goto('/mod/analytics');
  await expect(page.getByRole('heading', { name: 'Product analytics' })).toBeVisible();
});
