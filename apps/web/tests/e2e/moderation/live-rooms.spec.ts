import type { Browser, Page } from '@playwright/test';
import { signIn, type E2ERole } from '../support/auth';
import { expect, monitorBrowserIssues, test } from '../support/fixtures';
import { askForVideo, startRobot, videoOpens } from '../support/robot';

async function openAs(browser: Browser, role?: E2ERole) {
  const context = await browser.newContext({ baseURL: String(test.info().project.use.baseURL), locale: 'en-US' });
  // The room needs it, but browsers have it only over HTTPS.
  await context.addInitScript(() => {
    if (!('randomUUID' in crypto)) {
      let last = 0;
      const next = () => `00000000-0000-4000-8000-${String((last += 1)).padStart(4, '0')}${String(Date.now()).slice(-8)}`;
      Object.defineProperty(crypto, 'randomUUID', { value: next });
    }
  });
  const page = await context.newPage();
  const issues = monitorBrowserIssues(page);
  if (role) await signIn(page, role);
  return { page, issues, close: () => context.close() };
}

const accept = (page: Page) => page.once('dialog', (dialog) => void dialog.accept());

async function say(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('staff and owners handle a live room', async ({ browser, page }) => {
  test.setTimeout(150_000);
  const name = 'Owner Test Robot';
  const [first, second, third] = ['first', 'second', 'third'].map((word) => `${word} ${Date.now()}`) as [string, string, string];
  const robot = await startRobot('owner-test-robot');
  const viewer = await openAs(browser, 'viewer');
  const owner = await openAs(browser, 'owner');
  try {
    const room = viewer.page;
    await room.goto(robot.path);
    await room.getByRole('button', { name: 'Drive this robot' }).click();
    await expect(room.getByRole('button', { name: 'End turn' })).toBeVisible();

    // The moderator sees the driver, ends the turn and stops the robot.
    await signIn(page, 'moderator');
    await page.goto('/mod');
    const live = page.getByRole('listitem').filter({ hasText: name });
    await expect(live).toContainText('e2e_viewer drives');
    await live.getByRole('button', { name: `More for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'End turn' }).click();
    await expect(live).toContainText('Nobody drives');
    await expect(room.getByRole('button', { name: 'End turn' })).toHaveCount(0);

    await live.getByRole('button', { name: `Emergency stop: ${name}` }).click();
    await expect(live).toContainText('Emergency stop, pressed by e2e_moderator');
    accept(page);
    await live.getByRole('button', { name: `Allow driving: ${name}` }).click();
    await expect(live).toContainText('Nobody drives');

    // A removed message disappears from the open room.
    await say(room, first);
    await expect(room.getByLabel('Messages')).toContainText(first);
    await live.getByRole('button', { name: `More for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Show chat' }).click();
    const message = page.getByRole('listitem').filter({ hasText: first });
    accept(page);
    await message.getByRole('button', { name: 'Remove message from e2e_viewer' }).click();
    await expect(message).toContainText('Removed:');
    await expect(room.getByLabel('Messages')).not.toContainText(first);

    // A timeout, lifted by the owner.
    await message.getByRole('button', { name: 'More for message from e2e_viewer' }).click();
    await page.getByRole('menuitem', { name: 'Time out or ban' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('1 hour', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Spam', exact: true }).click();
    await dialog.getByRole('button', { name: 'Time out', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const own = owner.page;
    await own.goto(`/dashboard?robot=${robot.id}`);
    await own.getByRole('tab', { name: 'Activity' }).click();
    const panel = own.getByRole('tabpanel');
    await expect(panel).toContainText(/turns? by 1 person/);
    await expect(panel.getByRole('group', { name: 'Bans and timeouts' })).toContainText('Spam');
    await panel.getByRole('button', { name: 'Lift the timeout of' }).click();
    await expect(panel.getByRole('group', { name: 'Bans and timeouts' })).toContainText('None.');

    // A pause between chat messages.
    await own.getByRole('tab', { name: 'General' }).click();
    await panel.getByLabel('Pause between chat messages').selectOption('30');
    await own.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(own.getByText('Saved.', { exact: true }).first()).toBeVisible();

    await room.reload();
    await say(room, second);
    await expect(room.getByLabel('Messages')).toContainText(second);
    // Two messages in one second are refused anyway.
    await room.waitForTimeout(1500);
    await say(room, third);
    await expect(room.getByText(/^Wait \d+ more seconds/).first()).toBeVisible();
    await expect(room.getByLabel('Messages')).toContainText('Not sent');

    // Buttons from another robot.
    await own.goto(`/dashboard?robot=${robot.emptyRobotId}`);
    await own.getByRole('tab', { name: 'Controls' }).click();
    await panel.getByRole('button', { name: 'Copy from another robot' }).click();
    await panel.getByLabel('Copy buttons from').selectOption({ label: 'Owner Test Robot' });
    await panel.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(panel.getByRole('button', { name: /^Edit / }).first()).toBeVisible();

    // Only its owner sees a private robot on the start page.
    await own.goto('/');
    await expect(own.getByRole('link', { name: /Empty Robot.*Private, offline/ })).toBeVisible();
    await room.goto('/');
    await expect(room.getByRole('link', { name: /Owner Test Robot/ })).toBeVisible();
    await expect(room.getByText('Empty Robot')).toHaveCount(0);

    // A message to the person, and everything is in the log.
    await page.getByRole('navigation', { name: 'Moderation sections' }).getByRole('button', { name: 'Users' }).click();
    await page.getByLabel('Search users').fill('e2e_viewer');
    await page.getByRole('button', { name: /@e2e_viewer/ }).click();
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await dialog.getByRole('textbox').fill('Please be kind in the chat.');
    await dialog.getByRole('button', { name: 'Send message' }).click();
    await expect(dialog).toHaveCount(0);
    await room.goto('/');
    await room.getByRole('button', { name: /notifications/i }).click();
    await expect(room.getByText('Please be kind in the chat.').first()).toBeVisible();

    await page.goto('/mod?view=log');
    const log = page.getByRole('main');
    await expect(log).toContainText(`ended the turn`);
    await expect(log).toContainText(`pressed the emergency stop of ${name}`);
    await expect(log).toContainText('timed out');
  } finally {
    await robot.stop();
    // Not checked for console messages: without a camera the video library writes many of them.
    await viewer.close();
    await owner.close();
  }
});

test('an owner closes a live room, keeps people in it and invites by link', async ({ browser }) => {
  test.setTimeout(150_000);
  const robot = await startRobot('owner-test-robot');
  const viewer = await openAs(browser, 'viewer');
  const owner = await openAs(browser, 'owner');
  const guest = await openAs(browser);
  try {
    const [room, own] = [viewer.page, owner.page];
    const drive = room.getByRole('button', { name: 'Drive this robot' });
    await room.goto(robot.path);
    await expect(drive).toBeVisible();
    const before = await Promise.all([askForVideo(robot.id, 'viewer'), askForVideo(robot.id, 'viewer')]);
    expect(await videoOpens(before[0])).toBe(true);
    await guest.page.goto(robot.path);
    await expect(guest.page.getByText('Sign in to drive').first()).toBeVisible();

    // The signed-in person stays, the guest has to leave, and the old video access ends.
    await own.goto(`/dashboard?robot=${robot.id}`);
    const dialog = own.getByRole('dialog');
    await own.getByRole('button', { name: 'Make private' }).click();
    await expect(dialog).toContainText('2 people are in the room: e2e_viewer and 1 guest.');
    await dialog.getByRole('button', { name: 'Keep signed-in people' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(own.getByRole('button', { name: 'Remove e2e_viewer' })).toBeVisible();
    await expect(guest.page.getByText('Only invited people can enter this room.').first()).toBeVisible();
    await expect(drive).toBeVisible();
    // Used or not, a token from before does not open the video any more.
    expect(await Promise.all(before.map(videoOpens))).toEqual([false, false]);
    expect(await videoOpens(await askForVideo(robot.id, 'viewer'))).toBe(true);

    // The robot is on the start page of the invited person, until they leave.
    await room.goto('/');
    await expect(room.getByRole('link', { name: /Owner Test Robot.*Invited, live/ })).toBeVisible();
    await guest.page.goto('/');
    await expect(guest.page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(guest.page.getByText('Owner Test Robot')).toHaveCount(0);
    accept(room);
    await room.getByRole('button', { name: 'Leave Owner Test Robot' }).click();
    await expect(room.getByText('Owner Test Robot')).toHaveCount(0);
    await room.goto(robot.path);
    await expect(room.getByText('Only invited people can enter this room.').first()).toBeVisible();

    // The invite link brings them back.
    const link = await own.getByText('?invite=').innerText();
    expect(link).toContain('?invite=join-');
    const invite = new URL(link).pathname + new URL(link).search;
    await guest.page.goto(invite);
    await expect(guest.page.getByText('You are invited. Sign in to enter this room.')).toBeVisible();
    await room.goto(invite);
    await expect(drive).toBeVisible();

    // Whoever is removed cannot come back with the old link.
    await own.reload();
    await own.getByRole('button', { name: 'Remove e2e_viewer' }).click();
    await expect(room.getByText('Only invited people can enter this room.').first()).toBeVisible();
    await expect(own.getByText('?invite=')).not.toContainText(new URL(link).search);
    await room.goto(invite);
    await expect(room.getByText('Only invited people can enter this room.').first()).toBeVisible();
    const next = new URL(await own.getByText('?invite=').innerText());
    await room.goto(next.pathname + next.search);
    await expect(drive).toBeVisible();

    const invited = await askForVideo(robot.id, 'viewer');
    await own.getByRole('button', { name: 'Make private' }).click();
    await expect(dialog).toContainText('1 person is in the room: e2e_viewer.');
    await expect(dialog.getByRole('button', { name: 'Keep signed-in people' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Remove everyone' }).click();
    await expect(own.getByText('The robot is private.')).toBeVisible();
    await expect(drive).toHaveCount(0);
    expect(await videoOpens(invited)).toBe(false);
    await expect(askForVideo(robot.id, 'viewer')).rejects.toThrow('404');
  } finally {
    await robot.stop();
    await Promise.all([viewer.close(), owner.close(), guest.close()]);
  }
});

test('administrators close the registration, block a word and show a notice', async ({ browser, page }) => {
  await signIn(page, 'admin');
  await page.goto('/mod?view=system');
  const save = async () => {
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  };
  const visitor = await openAs(browser);
  try {
    await page.getByLabel('New accounts allowed').uncheck({ force: true });
    await page.getByPlaceholder('Add a word').fill('casino');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Notice at the top of the site').fill('Maintenance tonight.');
    await save();

    // The pages ask for the settings every ten seconds.
    await expect(async () => {
      await visitor.page.goto('/login?mode=register');
      await expect(visitor.page.getByText('New accounts are not possible at the moment.')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await visitor.page.goto('/');
    const notice = visitor.page.getByRole('complementary', { name: 'Notice' });
    await expect(notice).toContainText('Maintenance tonight.');
    await notice.getByRole('button').click();
    await visitor.page.reload();
    await expect(visitor.page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(notice).toHaveCount(0);
  } finally {
    await page.reload();
    await page.getByLabel('New accounts allowed').check({ force: true });
    await page.getByRole('button', { name: 'Remove casino' }).click();
    await page.getByLabel('Notice at the top of the site').fill('');
    await save();
    visitor.issues.assertNoUnexpectedIssues();
    await visitor.close();
  }
});
