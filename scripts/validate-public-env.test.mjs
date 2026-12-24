import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const good = {
  NEXT_PUBLIC_APP_URL: 'https://robots.example.com',
  NEXT_PUBLIC_API_URL: 'https://robots.example.com',
  NEXT_PUBLIC_WS_URL: 'wss://robots.example.com',
  NEXT_PUBLIC_LIVEKIT_URL: 'wss://robots.example.com',
  NEXT_PUBLIC_LEGAL_OPERATOR_NAME: 'Name',
  NEXT_PUBLIC_LEGAL_OPERATOR_EMAIL: 'me@example.com',
  NEXT_PUBLIC_LEGAL_OPERATOR_ADDRESS: 'Street 1',
  NEXT_PUBLIC_LEGAL_OPERATOR_COUNTRY: 'Germany',
  NEXT_PUBLIC_LEGAL_GOVERNING_LAW: 'Germany',
  PUBLIC_DEPLOYMENT: 'true',
};
const validate = (changes = {}) =>
  spawnSync(process.execPath, [new URL('validate-public-env.mjs', import.meta.url).pathname], {
    env: { ...good, ...changes },
    encoding: 'utf8',
  });

test('accepts addresses without a path', () => {
  assert.equal(validate().status, 0);
});

test('rejects the addresses older installations have in .env', () => {
  for (const [name, value] of Object.entries({
    NEXT_PUBLIC_API_URL: 'https://robots.example.com/api',
    NEXT_PUBLIC_WS_URL: 'wss://robots.example.com/ws',
    NEXT_PUBLIC_LIVEKIT_URL: 'wss://robots.example.com/rtc',
  })) {
    const result = validate({ [name]: value });
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, new RegExp(`${name} must be an address without a path`));
  }
});
