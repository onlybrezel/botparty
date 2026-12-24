import { createApiClient } from './api';
import { useAuth } from './store';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('API session restore', () => {
  it('starts a fresh bootstrap when an aborted generation is still pending', async () => {
    useAuth.setState({ hasHydrated: false });
    let rejectOld!: (reason: unknown) => void;
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'fresh-csrf' }))
      .mockResolvedValueOnce(jsonResponse({
        accessToken: 'fresh-access',
        user: { id: 'user-1', username: 'persisted-user', displayName: null,
          avatarUrl: null, role: 'USER', createdAt: '2026-07-18T00:00:00.000Z' },
      }));
    const client = createApiClient(window.location.origin);
    const oldController = new AbortController();
    const oldRestoration = client.restoreSession(oldController.signal);
    oldController.abort();
    const newRestoration = client.restoreSession(new AbortController().signal);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    rejectOld(new DOMException('Old document left', 'AbortError'));
    await expect(oldRestoration).resolves.toBe(false);
    await expect(newRestoration).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toMatchObject({ 'X-CSRF-Token': 'fresh-csrf' });
    expect(useAuth.getState().accessToken).toBe('fresh-access');
  });

  beforeEach(() => {
    sessionStorage.clear();
    useAuth.setState({
      accessToken: null,
      username: 'persisted-user',
      userId: 'user-1',
      displayName: 'Persisted User',
      role: 'USER',
      hasHydrated: false,
    });
    vi.restoreAllMocks();
  });

  it('aborts CSRF bootstrap without retrying or changing authentication when the page leaves', async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce((_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Page left', 'AbortError')));
      }),
    );
    const restoration = createApiClient(window.location.origin).restoreSession(controller.signal);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    controller.abort();
    await expect(restoration).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useAuth.getState()).toMatchObject({ username: 'persisted-user', hasHydrated: false });
  });

  it('recovers from a transient proxy failure during CSRF bootstrap', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: 'restored-access-token',
          user: {
            id: 'user-1',
            username: 'persisted-user',
            displayName: 'Persisted User',
            avatarUrl: null,
            role: 'USER',
            createdAt: '2026-07-18T00:00:00.000Z',
          },
        }),
      );

    const restored = await createApiClient('http://app.test').restoreSession();

    expect(restored).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useAuth.getState()).toMatchObject({
      accessToken: 'restored-access-token',
      hasHydrated: true,
      username: 'persisted-user',
    });
  });

  it('does not send a refresh request without a readable CSRF token', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ csrfToken: null }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: null }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: null }));

    const restored = await createApiClient('http://app.test').restoreSession();

    expect(restored).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [url, request] of fetchMock.mock.calls) {
      expect(url).toBe('http://app.test/api/v1/auth/csrf');
      expect(request?.method).toBe('GET');
    }
    expect(useAuth.getState()).toMatchObject({
      accessToken: null,
      hasHydrated: true,
      username: 'persisted-user',
    });
  });

  it('does not retry an explicitly rejected refresh session', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Session expired' }, 401));

    const restored = await createApiClient(window.location.origin).restoreSession();

    expect(restored).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      mode: 'same-origin',
    });
    expect(useAuth.getState()).toMatchObject({
      accessToken: null,
      hasHydrated: true,
      username: null,
    });
  });
});

describe('API request errors', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes browser-specific network failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('NetworkError'));

    await expect(createApiClient('http://app.test').health()).rejects.toMatchObject({
      message: 'Cannot reach the service. Check your connection and try again.',
      status: 0,
    });
  });

  it('keeps public viewer-token requests anonymous and does not start a session refresh', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-1' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Guest video unavailable' }, 401));
    const client = createApiClient('http://app.test');
    client.setToken('signed-in-access-token');

    await expect(client.robots.getPublicViewerToken('robot-1')).rejects.toMatchObject({
      status: 401,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, request] = fetchMock.mock.calls[1] ?? [];
    expect(request?.headers).not.toHaveProperty('Authorization');
    expect(request?.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1' });
  });

  it('gets a fresh security token when the old one is rejected', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'old' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'CSRF token mismatch' }, 403))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'new' }))
      .mockResolvedValueOnce(jsonResponse({ token: 'video', livekitUrl: 'wss://video.test' }, 201));

    await expect(
      createApiClient('http://app.test').robots.getPublicViewerToken('robot-1'),
    ).resolves.toMatchObject({ token: 'video' });
    expect(fetchMock.mock.calls[3]?.[1]?.headers).toMatchObject({ 'X-CSRF-Token': 'new' });
  });

  it('exposes the missing steps and the field of a rejected request', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        { code: 'GO_LIVE_INCOMPLETE', message: 'Not ready yet', missingSteps: ['camera'], field: 'visibility' },
        400,
      ),
    );
    const client = createApiClient('http://app.test');
    client.setToken('access');
    await expect(client.request('/robots/robot-1', { method: 'PUT', body: JSON.stringify({ visibility: 'PUBLIC' }) })).rejects.toMatchObject({
      code: 'GO_LIVE_INCOMPLETE',
      missingSteps: ['camera'],
      field: 'visibility',
    });
  });

  it('does not repeat the API prefix in replay links', () => {
    const client = createApiClient('http://app.test');
    expect(
      client.moderation.getAdminRecordingStreamUrl({
        fileName: 'a.mp4',
        playbackPath: '/api/v1/moderation/admin/recordings/a.mp4/signed?expires=1&signature=x',
      }),
    ).toBe('http://app.test/api/v1/moderation/admin/recordings/a.mp4/signed?expires=1&signature=x');
    expect(client.moderation.getAdminRecordingStreamUrl('a b.mp4')).toBe(
      'http://app.test/api/v1/moderation/admin/recordings/a%20b.mp4',
    );
  });
});
