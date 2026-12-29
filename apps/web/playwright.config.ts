import { defineConfig } from '@playwright/test';

// Chromium runs everything. The others run what depends on the browser: sessions and cookies,
// keyboard focus, going back, sockets, files and the live room.
const everyBrowser = [
  'browser-safety.spec.ts',
  'smoke.spec.ts',
  'accessibility/keyboard.spec.ts',
  'moderation/live-rooms.spec.ts',
  'navigation/public-flows.spec.ts',
  'settings/account-lifecycle.spec.ts',
].map((file) => `**/${file}`);

/** Started by scripts/test-e2e-docker.sh against the production images. */
export default defineConfig({
  testDir: './tests/e2e',
  outputDir: process.env['PLAYWRIGHT_OUTPUT_DIR'] ?? './test-results',
  timeout: 60_000,
  // The tests share one set of accounts and robots.
  workers: 1,
  forbidOnly: true,
  retries: 0,
  // A broken site would otherwise run into the timeout of every single test.
  maxFailures: 3,
  reporter: [['line']],
  projects: [
    // First, because the pictures need the data as it was created.
    { name: 'visual-chromium', testMatch: 'visual/**', use: { browserName: 'chromium' } },
    { name: 'chromium', testIgnore: 'visual/**', use: { browserName: 'chromium' } },
    { name: 'firefox', testMatch: everyBrowser, use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: everyBrowser, use: { browserName: 'webkit' } },
  ],
  expect: {
    toHaveScreenshot: { animations: 'disabled', maxDiffPixelRatio: 0.0002 },
  },
  use: {
    baseURL: process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://127.0.0.1:3000',
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
});
