import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const page = readFileSync('www/index.html', 'utf8');
let window, phone, websiteAnswers;

beforeEach(async () => {
  vi.useFakeTimers();
  websiteAnswers = false;
  phone = vi.fn(async () => ({ address: 'https://botparty.test' }));
  ({ window } = new JSDOM(page, {
    runScripts: 'dangerously',
    beforeParse(target) {
      Object.assign(target, { setTimeout, Capacitor: { nativePromise: phone } });
      target.performance.now = () => performance.now();
      Object.defineProperty(target.document, 'hidden', { value: false, writable: true });
      target.Image = class {
        set src(address) {
          expect(String(address)).toMatch(/^https:\/\/botparty\.test\//);
          if (websiteAnswers !== 'never') queueMicrotask(() => (websiteAnswers ? this.onload() : this.onerror()));
        }
      };
    },
  }));
});
afterEach(() => {
  window.close();
  vi.useRealTimers();
});

const opened = () => phone.mock.calls.filter(([, method]) => method === 'retry').length;
const seconds = (count) => vi.advanceTimersByTimeAsync(count * 1000);

test('the page opens the website by itself as soon as it answers', async () => {
  await seconds(30);
  expect(opened()).toBe(0);
  websiteAnswers = true;
  await seconds(4);
  expect(opened()).toBe(1);
  // The website is loading, starting again would only make it slower.
  await seconds(10);
  expect(opened()).toBe(1);
  await seconds(20);
  expect(opened()).toBe(2);
});

test('a check without an answer does not stop the next ones', async () => {
  websiteAnswers = 'never';
  await seconds(5);
  websiteAnswers = true;
  await seconds(20);
  expect(opened()).toBe(1);
});

test('nothing is checked while the app is in the background', async () => {
  websiteAnswers = true;
  window.document.hidden = true;
  await seconds(60);
  expect(opened()).toBe(0);
  window.document.hidden = false;
  await seconds(4);
  expect(opened()).toBe(1);
});

test('the button can be used again when the website does not answer', async () => {
  const button = window.document.querySelector('button');
  button.click();
  expect(opened()).toBe(1);
  expect(button.disabled).toBe(true);
  await seconds(7);
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe('Try again');
  button.click();
  expect(opened()).toBe(2);
});
