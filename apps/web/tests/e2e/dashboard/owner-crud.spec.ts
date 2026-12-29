import { signIn } from '../support/auth';
import { expect, test } from '../support/fixtures';

test('robot owners can create, edit, open, and delete a robot through visible controls', async ({
  page,
}) => {
  await signIn(page, 'owner');
  await page.goto('/dashboard/robots/new');
  await expect(page).toHaveURL(/\/dashboard#new-robot$/);
  await expect(page.getByRole('heading', { name: 'Add robot' })).toBeVisible();

  const suffix = `${test.info().project.name}-${Date.now().toString(36)}`;
  const robotName = `QA Rover ${suffix}`;
  const editedName = `QA Rover Updated ${suffix}`;
  await page.getByLabel('Name', { exact: true }).fill(robotName);
  await page.getByRole('button', { name: 'Create robot' }).dblclick();
  await expect(page.getByText('This code is shown only once.')).toBeVisible();
  await expect(page.getByText(`Waiting for ${robotName}...`)).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Who can enter')).toHaveValue('PEOPLE');
  await expect(page.getByRole('button', { name: 'Make public' })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill(editedName);
  await page.getByLabel('Description').fill('Mobile-ready rover – hello 🚗');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: editedName, level: 1 })).toBeVisible();

  // An emptied description stays empty.
  await page.getByLabel('Description').fill('');
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().includes('/robots/'),
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(editedName);
  await expect(page.getByLabel('Description')).toHaveValue('');

  await page.getByRole('link', { name: 'Open room', exact: true }).click();
  await expect(page).toHaveURL(/\/robot\/e2e_owner\//);
  await expect(page.getByRole('heading', { name: editedName })).toBeVisible();

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'My robots', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: robotName, exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: editedName, exact: true }).click();
  await page.getByRole('tab', { name: 'Advanced' }).click();
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain(`Delete ${editedName}?`);
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Delete robot' }).click();
  await expect(page.getByText(`${editedName} was deleted.`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Owner Test Robot', level: 1 })).toBeVisible();
});
