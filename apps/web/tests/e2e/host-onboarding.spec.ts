import { signIn } from './support/auth';
import { expect, test } from './support/fixtures';

test('the host entry route creates a private robot and shows how to connect it', async ({
  page,
}) => {
  await signIn(page, 'owner');
  await page.goto('/dashboard/robots/new');

  await expect(page).toHaveURL(/\/dashboard#new-robot$/);
  await expect(page.getByRole('heading', { name: 'Add robot' })).toBeVisible();

  const name = `E2E Host Robot ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create robot' }).click();

  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('This code is shown only once.')).toBeVisible();
  await expect(page.getByText(`Waiting for ${name}...`)).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Who can enter')).toHaveValue('PEOPLE');
  await expect(page.getByRole('button', { name: 'Make public' })).toBeVisible();

  await page.getByRole('tab', { name: 'Advanced' }).click();
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain(`Delete ${name}?`);
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Delete robot' }).click();
  await expect(page.getByText(`${name} was deleted.`)).toBeVisible();
});
