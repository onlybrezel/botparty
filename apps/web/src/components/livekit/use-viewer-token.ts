'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { usePhoneAppLeft } from '@/lib/phone-app';

export type ViewerCredentials = { id: number; token: string; url: string };

async function loadToken(robotId: string, signedIn: boolean) {
  if (signedIn) {
    try {
      return await api.robots.getViewerToken(robotId, false);
    } catch {
      // The room may still be open to everyone.
    }
  }
  return api.robots.getPublicViewerToken(robotId);
}

/** Gets a video token and keeps trying, a little slower each time, until the video plays. */
export function useViewerToken({
  robotId,
  enabled: allowed,
  userId = null,
  roomAccessToken = null,
}: {
  robotId: string;
  enabled: boolean;
  userId?: string | null;
  roomAccessToken?: string | null;
}) {
  const left = usePhoneAppLeft();
  const enabled = allowed && !left;
  const [credentials, setCredentials] = useState<ViewerCredentials | null>(null);
  const [videoMissing, setVideoMissing] = useState(false);
  const [openElsewhere, setOpenElsewhere] = useState(false);
  const [round, setRound] = useState(0);
  const failuresRef = useRef(0);

  const retryVideo = useCallback(() => {
    failuresRef.current += 1;
    setVideoMissing(true);
    setRound((value) => value + 1);
  }, []);

  const onVideoPlaying = useCallback(() => {
    failuresRef.current = 0;
    setVideoMissing(false);
  }, []);

  // LiveKit allows one connection per person. Without a pause two tabs would push each other out forever.
  const onOpenElsewhere = useCallback(() => {
    setCredentials(null);
    setOpenElsewhere(true);
  }, []);
  const playHere = useCallback(() => setOpenElsewhere(false), []);

  useEffect(() => {
    if (!enabled || openElsewhere) {
      failuresRef.current = 0;
      setCredentials(null);
      setVideoMissing(false);
      return;
    }
    let active = true;
    const failures = failuresRef.current;
    const timer = window.setTimeout(
      () => {
        loadToken(robotId, userId !== null)
          .then(({ token, livekitUrl }) => {
            if (!active) return;
            setCredentials((current) => ({
              id: (current?.id ?? 0) + 1,
              token,
              url: process.env['NEXT_PUBLIC_LIVEKIT_URL'] ?? livekitUrl,
            }));
          })
          .catch(() => {
            if (!active) return;
            setCredentials(null);
            retryVideo();
          });
      },
      failures === 0 ? 0 : Math.min(1000 * 1.5 ** failures, 30_000),
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [enabled, openElsewhere, retryVideo, robotId, roomAccessToken, round, userId]);

  return { credentials, videoMissing, openElsewhere, retryVideo, onVideoPlaying, onOpenElsewhere, playHere };
}
