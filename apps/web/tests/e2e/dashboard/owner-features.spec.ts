import { signIn } from '../support/auth';
import { expect, test } from '../support/fixtures';

test('robot owners can manage people, buttons, the picture, cameras, webhooks and the connection code', async ({
  page,
}) => {
  const project = test.info().project.name;
  await signIn(page, 'owner');
  await page.goto('/dashboard');
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByLabel('Name', { exact: true })).toHaveValue('Owner Test Robot');

  await panel.getByLabel('Who can enter').selectOption('PEOPLE');
  await panel.getByLabel('Add a person').fill('e2e_viewer');
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await panel.getByRole('button', { name: 'Remove e2e_viewer' }).click();
  await expect(panel.getByRole('button', { name: 'Remove e2e_viewer' })).toHaveCount(0);

  await panel.getByLabel('Picture file').setInputFiles('public/brand/favicon-32x32.png');
  const picture = panel.getByRole('img', { name: 'Owner Test Robot' });
  await expect(picture).toBeVisible();
  await panel.getByRole('button', { name: 'Remove picture' }).click();
  await expect(picture).toHaveCount(0);

  await page.getByRole('tab', { name: 'Controls' }).click();
  const label = `QA Horn ${project}`;
  await panel.getByRole('button', { name: 'Add button' }).click();
  await panel.getByLabel('Text', { exact: true }).fill(label);
  await panel.getByLabel('Command', { exact: true }).fill('qa_horn');
  await panel.getByRole('button', { name: 'Save button' }).click();
  await panel.getByRole('button', { name: `Move ${label} up` }).click();
  await expect(panel.getByRole('button', { name: `Move ${label} down` })).toBeEnabled();
  await panel.getByRole('button', { name: `Edit ${label}` }).click();
  await panel.getByLabel('Text', { exact: true }).fill(`${label} 2`);
  await panel.getByRole('button', { name: 'Save button' }).click();
  page.once('dialog', async (dialog) => dialog.accept());
  await panel.getByRole('button', { name: `Edit ${label} 2` }).click();
  await panel.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(panel.getByText(`${label} 2`, { exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Advanced' }).click();
  const camera = `qa-${project}`;
  await panel.getByLabel('Camera name').fill(camera);
  await panel.getByRole('button', { name: 'Add camera' }).click();
  await expect(panel.getByText(camera, { exact: true })).toBeVisible();
  page.once('dialog', async (dialog) => dialog.accept());
  await panel.getByRole('button', { name: `Delete camera ${camera}` }).click();
  await expect(panel.getByText(camera, { exact: true })).toHaveCount(0);

  const webhookUrl = `https://example.com/botparty/${project}`;
  await panel.getByLabel('Webhook address').fill(webhookUrl);
  await panel.getByRole('button', { name: 'Add webhook' }).click();
  await expect(panel.getByText('This secret is shown only once.')).toBeVisible();
  page.once('dialog', async (dialog) => dialog.accept());
  await panel.getByRole('button', { name: `Delete webhook ${webhookUrl}` }).click();
  await expect(panel.getByText(webhookUrl)).toHaveCount(0);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Create a new connection code');
    await dialog.accept();
  });
  await panel.getByRole('button', { name: 'New connection code' }).click();
  await expect(panel.getByText('This code is shown only once.')).toBeVisible();
});
