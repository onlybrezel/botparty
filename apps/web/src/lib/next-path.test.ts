import { loginPath, readRememberedNextPath, rememberNextPath, safeNextPath } from './next-path';

describe('safeNextPath', () => {
  it.each(['/robot/olivia/rover-one?drive=1', '/dashboard#new-robot', '/'])('keeps %s', (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    'https://evil.test/',
    '//evil.test',
    '/\\evil.test',
    '/%2e%2e//evil.test',
    '/\t/evil.test',
    'javascript:alert(1)',
    '/login?next=/',
    '',
    null,
  ])('rejects %s', (path) => {
    expect(safeNextPath(path)).toBeNull();
  });

  it('builds the sign-in link and remembers the target for the confirmation mail', () => {
    expect(loginPath('/robot/a/b?drive=1')).toBe('/login?next=%2Frobot%2Fa%2Fb%3Fdrive%3D1');
    rememberNextPath('/robot/a/b?drive=1');
    expect(readRememberedNextPath()).toBe('/robot/a/b?drive=1');
    rememberNextPath(null);
    expect(readRememberedNextPath()).toBeNull();
  });
});
