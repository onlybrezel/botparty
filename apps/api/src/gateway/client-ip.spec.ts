import { resolveClientIp } from './client-ip';

describe('resolveClientIp', () => {
  it.each([
    [undefined, '203.0.113.7', '203.0.113.7'],
    ['203.0.113.7', '172.18.0.2', '203.0.113.7'],
    // Whatever the visitor sends himself is further left.
    ['1.2.3.4, 203.0.113.7', '::ffff:172.18.0.2', '203.0.113.7'],
    ['1.2.3.4, 203.0.113.7, 10.0.0.5', '127.0.0.1', '203.0.113.7'],
    ['2001:db8::1', 'fd00::2', '2001:db8::1'],
    [undefined, '127.0.0.1', '127.0.0.1'],
    [undefined, undefined, 'unknown'],
  ])('%s via %s is %s', (forwardedFor, remoteAddress, expected) => {
    expect(resolveClientIp(forwardedFor, remoteAddress)).toBe(expected);
  });
});
