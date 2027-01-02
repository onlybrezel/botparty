// BOTPARTY_APP_URL builds a test app for another server, for example http://127.0.0.1:3000.
const url = process.env.BOTPARTY_APP_URL || 'https://botparty.live';

/** @type {import('@capacitor/cli').CapacitorConfig} */
module.exports = {
  appId: 'live.botparty.app',
  appName: 'BotParty',
  webDir: 'www',
  appendUserAgent: 'BotPartyApp',
  server: { url, errorPath: 'index.html' },
  android: { path: 'android' },
  // MainActivity does this, together with the fullscreen.
  plugins: { SystemBars: { disabled: true } },
};
