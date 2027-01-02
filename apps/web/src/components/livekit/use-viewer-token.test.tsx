import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useViewerToken } from './use-viewer-token';

vi.mock('@/lib/api', () => ({
  api: {
    robots: { getPublicViewerToken: () => Promise.resolve({ token: 'token', livekitUrl: 'wss://video.test' }) },
  },
}));

const setHidden = (hidden: boolean) =>
  act(() => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  });

afterEach(() => vi.restoreAllMocks());

test('the phone app ends the video when it is left and starts it again after that', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 BotPartyApp');
  const { result } = renderHook(() => useViewerToken({ robotId: 'robot-1', enabled: true }));
  await waitFor(() => expect(result.current.credentials).not.toBeNull());
  setHidden(true);
  expect(result.current.credentials).toBeNull();
  setHidden(false);
  await waitFor(() => expect(result.current.credentials).not.toBeNull());
});

test('a hidden browser tab keeps the video', async () => {
  const { result } = renderHook(() => useViewerToken({ robotId: 'robot-1', enabled: true }));
  await waitFor(() => expect(result.current.credentials).not.toBeNull());
  setHidden(true);
  expect(result.current.credentials).not.toBeNull();
});
