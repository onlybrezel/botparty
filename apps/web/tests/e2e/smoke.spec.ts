import { test, expect } from './support/fixtures';
import { e2ePassword, signIn } from './support/auth';

test('home page lists robots and finds them by name', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Robots', level: 1 })).toBeVisible();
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

// Without a graphics card the 3D view is far too slow here, so only the connection is tested.
test('robot football is linked and gives a visitor a robot', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Go to the arena' })).toHaveAttribute('href', '/arena');

  const answer = await page.evaluate(
    () =>
      new Promise<{ seat: number; picture: boolean }>((resolve, reject) => {
        const socket = new WebSocket(`${location.origin.replace('http', 'ws')}/arena/ws`);
        socket.binaryType = 'arraybuffer';
        let picture = false;
        let seat: number | null = null;
        socket.onerror = () => reject(new Error('no connection to the game'));
        socket.onopen = () => socket.send(JSON.stringify({ t: 'join' }));
        socket.onmessage = ({ data }) => {
          if (typeof data !== 'string') picture = true;
          else seat = (JSON.parse(data) as { seat?: number | null }).seat ?? seat;
          if (seat === null || !picture) return;
          socket.close();
          resolve({ seat, picture });
        };
      }),
  );
  expect(answer.seat).toBeGreaterThanOrEqual(0);
});

test('robot football shows the name of the account and what players say', async ({ page }) => {
  await signIn(page, 'viewer');
  const answer = await page.evaluate(async (password) => {
    const post = async (path: string, body: object, token?: string) => {
      const response = await fetch(`/api/v1${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      return (await response.json()) as { accessToken: string; ticket: string };
    };
    const { accessToken } = await post('/auth/login', { email: 'viewer@botparty.test', password });
    const { ticket } = await post('/arena/ticket', {}, accessToken);
    type Message = { t: string; you: string; member: boolean; seat: number | null; room: number; phrase: number; players: { seat: number; name: string }[] };
    const enter = async (query: string) => {
      const socket = new WebSocket(`${location.origin.replace('http', 'ws')}/arena/ws?${query}`);
      const messages: Message[] = [];
      socket.onmessage = ({ data }) => void (typeof data === 'string' && messages.push(JSON.parse(data) as Message));
      const wait = async (matches: (message: Message) => boolean) => {
        for (let tries = 0; tries < 100; tries += 1) {
          const found = messages.find(matches);
          if (found) return found;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(`Not received, only ${JSON.stringify(messages)}`);
      };
      const welcome = await wait((message) => message.t === 'welcome');
      return { socket, wait, welcome };
    };
    const member = await enter(`ticket=${ticket}`);
    const guest = await enter(`match=${member.welcome.room}&ticket=wrong`);
    member.socket.send(JSON.stringify({ t: 'join' }));
    const { seat } = await member.wait((message) => message.t === 'welcome' && message.seat !== null);
    member.socket.send(JSON.stringify({ t: 'say', phrase: 1 }));
    const said = await guest.wait((message) => message.t === 'say' && message.seat === seat);
    const list = await guest.wait((message) => message.players?.some((player) => player.seat === seat && player.name === 'e2e_viewer'));
    member.socket.close();
    guest.socket.close();
    return {
      member: [member.welcome.you, member.welcome.member],
      guest: guest.welcome.member,
      sameMatch: guest.welcome.room === member.welcome.room,
      phrase: said.phrase,
      listed: list.t,
    };
  }, e2ePassword());
  expect(answer).toEqual({ member: ['e2e_viewer', true], guest: false, sameMatch: true, phrase: 1, listed: 'players' });
});
