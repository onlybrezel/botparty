'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const PHONE_ON_ITS_SIDE = '(orientation: landscape) and (max-height: 540px) and (pointer: coarse)';

/** Fullscreen for video and controls together. A phone held sideways shows the same view. */
export function useRoomStage(allowLandscape: boolean) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLandscape, setIsLandscape] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(PHONE_ON_ITS_SIDE);
    const sync = () => setIsLandscape(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      if (document.fullscreenElement) void document.exitFullscreen();
      setIsFullscreen(false);
      return;
    }
    // iPhones cannot do this. There the stage simply covers the page.
    setIsFullscreen(true);
    stageRef.current?.requestFullscreen?.().catch(() => undefined);
  }, [isFullscreen]);

  return {
    stageRef,
    isFullscreen,
    isLandscape,
    overlay: isFullscreen || (isLandscape && allowLandscape),
    toggleFullscreen,
  };
}
