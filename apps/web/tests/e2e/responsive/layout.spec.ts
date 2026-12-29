import type { Page } from '@playwright/test';
import { signIn } from '../support/auth';
import { expect, test } from '../support/fixtures';

// The narrowest width of every layout, where something is most likely to stick out,
// and a phone on its side.
const viewports = [
  { width: 320, height: 568 },
  { width: 640, height: 900 },
  { width: 768, height: 1024 },
  { width: 844, height: 390 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];

async function expectNoPageOverflow(page: Page, context: string) {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const read = () =>
      page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        return {
          extra: Math.max(0, document.documentElement.scrollWidth - width),
          offenders: Array.from(document.querySelectorAll<HTMLElement>('body *'))
            .filter((element) => {
              const bounds = element.getBoundingClientRect();
              return bounds.right > width + 1 || bounds.left < -1;
            })
            .slice(0, 5)
            .map((element) => `${element.tagName} ${element.className} ${element.textContent?.trim().slice(0, 80)}`),
        };
      });
    await expect
      .poll(async () => (await read()).extra, { message: `${context} at ${viewport.width}x${viewport.height}` })
      .toBe(0)
      .catch(async (error: Error) => {
        throw new Error(`${error.message}\n${(await read()).offenders.join('\n')}`);
      });
  }
}

test('public pages fit every screen', async ({ page }) => {
  for (const route of ['/', '/login', '/docs', '/robot/admin/test-robot']) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoPageOverflow(page, route);
  }
});

test('account pages fit every screen', async ({ page }) => {
  await signIn(page, 'owner');
  for (const route of ['/settings', '/sessions']) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoPageOverflow(page, route);
  }

  await page.goto('/dashboard');
  for (const tab of ['General', 'Activity', 'Controls', 'Advanced']) {
    await page.getByRole('tab', { name: tab }).click();
    await page.waitForLoadState('networkidle');
    await expectNoPageOverflow(page, `robot page ${tab}`);
  }

  await page.getByRole('button', { name: 'Notifications' }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible();
  await expectNoPageOverflow(page, 'notifications');
});

test('the menu is a button on small screens and a bar on large ones', async ({ page }) => {
  await page.goto('/');
  const robots = page.getByRole('link', { name: 'Robots', exact: true });
  for (const { width, height } of viewports) {
    await page.setViewportSize({ width, height });
    if (width < 1024) {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
      await expect(robots).toBeVisible();
      await page.getByRole('button', { name: 'Close navigation menu' }).click();
    } else {
      await expect(robots).toBeVisible();
    }
  }
});
