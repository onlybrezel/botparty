import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from './proxy';
import { createRobotPublic } from './test/robot-fixtures';

describe('proxy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('redirects a public legacy robot URL before any layout HTML is streamed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify(createRobotPublic({
      slug: 'test-robot', owner: { id: 'admin-id', username: 'admin', displayName: 'Administrator', avatarUrl: null },
    }))));
    const response = await proxy(new NextRequest('https://botparty.test/robot/test-robot?view=compact'));
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe('https://botparty.test/robot/admin/test-robot?view=compact');
    expect(await response.text()).toBe('');
  });

  it.each(['missing', 'private', 'unavailable'])('preserves page handling for %s legacy rooms', async (kind) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    if (kind === 'unavailable') fetchMock.mockRejectedValueOnce(new TypeError('Network failure'));
    else fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const response = await proxy(new NextRequest('https://botparty.test/robot/test-robot'));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('does not look up canonical rooms and safely handles encoded legacy slugs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
    await proxy(new NextRequest('https://botparty.test/robot/admin/test-robot'));
    expect(fetchMock).not.toHaveBeenCalled();
    await proxy(new NextRequest('https://botparty.test/robot/test%20robot'));
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/robots\/test%20robot$/);
    const response = await proxy(new NextRequest('https://botparty.test/robot/%ZZ'));
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['rsc', 'next-router-prefetch'])('keeps router requests in the Next.js redirect protocol: %s', async (header) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const response = await proxy(new NextRequest('https://botparty.test/robot/test-robot?_rsc=payload', { headers: { [header]: '1' } }));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['/explore', '/'],
    ['/explore?tag=warehouse&sort=popular', '/?tag=warehouse'],
    ['/explore/search?q=rover', '/?q=rover'],
    ['/leaderboard?period=week', '/'],
  ])('sends the old address %s to the start page', async (from, to) => {
    const response = await proxy(new NextRequest(`https://botparty.test${from}`));
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(`https://botparty.test${to}`);
  });

  it.each(['/pricing', '/wallet'])('hides %s while payments are off', async (path) => {
    const response = await proxy(new NextRequest(`https://botparty.test${path}`));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://botparty.test/');
  });

  it('lets other sites frame embeds only', async () => {
    const embed = await proxy(new NextRequest('https://botparty.test/embed/olivia/rover'));
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors https: http:');
    const room = await proxy(new NextRequest('https://botparty.test/robot/olivia/rover'));
    expect(room.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});
