import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, expect, test, vi } from 'vitest';

const script = readFileSync('www/app.js', 'utf8');
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 7) Chrome/133.0.0.0 Mobile Safari/537.36 BotPartyApp';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 BotPartyApp';

let window;
afterEach(() => window.close());

/** Opens a page in the app. Returns what the page sends to the phone. */
async function start(page = '', { userAgent = ANDROID, theme } = {}) {
  ({ window } = new JSDOM(page, { url: 'http://localhost/', runScripts: 'outside-only' }));
  if (theme) window.localStorage.setItem('botparty.preferences.v2', JSON.stringify({ state: { theme } }));
  const phone = vi.fn(() => Promise.resolve({}));
  // What jsdom does not have.
  window.Capacitor = { nativePromise: phone };
  window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: false });
  window.requestAnimationFrame = (next) => setTimeout(next);
  window.CSSStyleSheet.prototype.replaceSync = () => undefined;
  window.document.adoptedStyleSheets = [];
  window.URL.createObjectURL = () => 'blob:http://localhost/1';
  window.URL.revokeObjectURL = () => undefined;
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent });
  setHidden(false);

  window.eval(script);
  const calls = (name) => phone.mock.calls.filter(([, method]) => method === name).map(([, , options]) => options);
  await vi.waitFor(() => expect(calls('ready')).toHaveLength(1));
  return { calls, look: () => calls('show').at(-1) };
}

const find = (selector) => window.document.querySelector(selector);
const setHidden = (hidden) => Object.defineProperty(window.document, 'hidden', { value: hidden, configurable: true });

test('the stage turns the phone and hides its bars until it is closed or gone', async () => {
  const { look } = await start('<div id="stage"></div>');
  const changed = vi.fn();
  window.document.addEventListener('fullscreenchange', changed);

  await find('#stage').requestFullscreen();
  expect(window.document.fullscreenElement).toBe(find('#stage'));
  expect(look()).toMatchObject({ fullscreen: true, hideBars: true, black: true });
  await window.document.exitFullscreen();
  expect(window.document.fullscreenElement).toBeNull();
  expect(look()).toMatchObject({ fullscreen: false, hideBars: false, black: false });

  // The page went on to another one without closing the stage.
  await find('#stage').requestFullscreen();
  find('#stage').remove();
  await vi.waitFor(() => expect(window.document.fullscreenElement).toBeNull());
  expect(look().fullscreen).toBe(false);
  expect(changed).toHaveBeenCalledTimes(4);
});

test('the back button closes what is open and never presses Esc for the driver', async () => {
  await start('<div id="stage"></div>');
  const keys = vi.fn();
  window.addEventListener('keydown', ({ key }) => keys(key));

  expect(window.botpartyBack()).toBe(false);
  await find('#stage').requestFullscreen();
  expect(window.botpartyBack()).toBe(true);
  expect(window.document.fullscreenElement).toBeNull();

  const closed = vi.fn();
  window.document.body.innerHTML =
    '<button aria-controls="mobile-navigation"></button><nav id="mobile-navigation"></nav>';
  find('button').addEventListener('click', closed);
  expect(window.botpartyBack()).toBe(true);
  expect(closed).toHaveBeenCalledOnce();
  expect(keys).not.toHaveBeenCalled();

  window.document.body.innerHTML = '<div role="dialog"></div>';
  expect(window.botpartyBack()).toBe(true);
  expect(keys).toHaveBeenCalledWith('Escape');
});

test('the screen stays on for a wake lock or a video, and only while the app is open', async () => {
  const { look } = await start('<video></video>');
  const lock = await window.navigator.wakeLock.request('screen');
  expect(look().awake).toBe(true);
  await lock.release();
  expect(look().awake).toBe(false);

  Object.defineProperties(find('video'), { paused: { value: false }, videoWidth: { value: 1280 } });
  find('video').dispatchEvent(new window.Event('playing'));
  expect(look().awake).toBe(true);
  setHidden(true);
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  expect(look().awake).toBe(false);
  await expect(window.navigator.wakeLock.request('screen')).rejects.toThrow('not visible');
});

test('the phone gets the colours chosen on the website', async () => {
  const { look } = await start('<html data-theme="dark"></html>', { theme: 'dark' });
  expect(look()).toMatchObject({ theme: 'dark', dark: true });
  window.document.documentElement.dataset.theme = 'light';
  await vi.waitFor(() => expect(look().dark).toBe(false));
});

test('controls that are held down can be felt, other buttons cannot', async () => {
  const { calls } = await start('<button class="touch-none"><i></i></button><button id="other"></button>', {
    userAgent: IPHONE,
  });
  const press = (selector) => find(selector).dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  press('#other');
  expect(calls('tap')).toHaveLength(0);
  press('i');
  expect(calls('tap')).toHaveLength(1);
  window.navigator.vibrate(200);
  expect(calls('buzz')).toHaveLength(1);
});

test('Android shares a link with its text', async () => {
  const { calls } = await start();
  await window.navigator.share({ title: 'Rover', text: 'Drive it', url: 'https://botparty.live/robot/a/rover' });
  expect(calls('share')).toEqual([{ title: 'Rover', text: 'Drive it\nhttps://botparty.live/robot/a/rover' }]);
});

test('a file made by the page goes to the phone', async () => {
  const { calls } = await start('<a download="data.json"></a>');
  find('a').href = window.URL.createObjectURL({ text: () => Promise.resolve('{}') });
  find('a').click();
  window.URL.revokeObjectURL(find('a').href);
  await vi.waitFor(() => expect(calls('save')).toEqual([{ name: 'data.json', text: '{}' }]));
});
