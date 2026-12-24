'use client';

import type { ChangeEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/lib/api';
import type { OwnerRobot } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';

async function waitForRenderableVideoFrame(
  video: HTMLVideoElement,
  timeoutMs = 4000,
): Promise<boolean> {
  if (
    video.videoWidth > 0 &&
    video.videoHeight > 0 &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timeoutId: number | null = null;
    let animationFrameId: number | null = null;
    let frameRequestId: number | null = null;

    const hasRenderableFrame = () =>
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;

    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;

      if (timeoutId) window.clearTimeout(timeoutId);
      if (animationFrameId !== null) window.cancelAnimationFrame(animationFrameId);
      if (frameRequestId !== null && 'cancelVideoFrameCallback' in video) {
        (
          video as HTMLVideoElement & {
            cancelVideoFrameCallback?: (handle: number) => void;
          }
        ).cancelVideoFrameCallback?.(frameRequestId);
      }

      video.removeEventListener('loadeddata', checkReady);
      video.removeEventListener('playing', checkReady);
      video.removeEventListener('resize', checkReady);
      resolve(value);
    };

    const checkReady = () => {
      if (hasRenderableFrame()) finish(true);
    };

    timeoutId = window.setTimeout(() => finish(hasRenderableFrame()), timeoutMs);
    video.addEventListener('loadeddata', checkReady);
    video.addEventListener('playing', checkReady);
    video.addEventListener('resize', checkReady);

    if ('requestVideoFrameCallback' in video) {
      frameRequestId = (
        video as HTMLVideoElement & {
          requestVideoFrameCallback: (callback: () => void) => number;
        }
      ).requestVideoFrameCallback(checkReady);
    } else {
      const poll = () => {
        if (settled) return;
        if (hasRenderableFrame()) {
          finish(true);
          return;
        }
        animationFrameId = window.requestAnimationFrame(poll);
      };
      animationFrameId = window.requestAnimationFrame(poll);
    }

    checkReady();
  });
}

type PictureOperation = 'upload' | 'snapshot' | 'remove';

export function useRobotPicture(
  robot: OwnerRobot,
  previewAvailable: boolean,
  onRobotUpdated: (robot: OwnerRobot) => void,
) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const triedRef = useRef(false);
  const [busy, setBusy] = useState<PictureOperation | null>(null);

  const savePicture = useCallback(
    async (dataUrl: string, operation: 'upload' | 'snapshot', silent = false) => {
      setBusy(operation);
      try {
        onRobotUpdated(await api.robots.uploadRobotThumbnail(robot.id, dataUrl));
        if (!silent) pushToast('Picture saved.', 'success');
      } catch (error) {
        if (!silent) pushToast(error instanceof Error ? error.message : 'Could not save the picture.', 'error', 3200);
      } finally {
        setBusy(null);
      }
    },
    [onRobotUpdated, robot.id],
  );

  const chooseFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;

      if (!file.type.startsWith('image/')) {
        pushToast('Please choose an image file.', 'error', 2600);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        if (!result) {
          pushToast('Could not read that image file.', 'error', 2600);
          return;
        }

        const image = new window.Image();
        image.onload = () => {
          const maxDimension = 1280;
          const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          if (!context) {
            pushToast('Could not read that image file.', 'error', 2600);
            return;
          }
          context.drawImage(image, 0, 0, width, height);
          void savePicture(canvas.toDataURL('image/jpeg', 0.82), 'upload');
        };
        image.onerror = () => pushToast('Could not read that image file.', 'error', 2600);
        image.src = result;
      };
      reader.onerror = () => pushToast('Could not read that image file.', 'error', 2600);
      reader.readAsDataURL(file);
    },
    [savePicture],
  );

  const takePicture = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent === true;
      const video = previewRef.current?.querySelector<HTMLVideoElement>('[data-main-camera] video') ?? null;
      if (!video) {
        if (!silent) pushToast('No camera picture yet. Try again in a moment.', 'error', 2600);
        return;
      }

      const frameReady = await waitForRenderableVideoFrame(video);
      if (!frameReady || video.videoWidth <= 0 || video.videoHeight <= 0) {
        if (!silent) {
          pushToast('No camera picture yet. Try again in a moment.', 'error', 2600);
        }
        return;
      }

      const canvas = document.createElement('canvas');
      const maxDimension = 1280;
      const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        if (!silent) {
          pushToast('This browser cannot take a picture from the camera.', 'error', 2600);
        }
        return;
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      await savePicture(canvas.toDataURL('image/jpeg', 0.82), 'snapshot', silent);
    },
    [savePicture],
  );

  useEffect(() => {
    // Give a new robot a first picture. Once per visit, so a removed picture stays removed.
    if (robot.thumbnailUrl) triedRef.current = true;
    if (!previewAvailable || busy !== null || triedRef.current) return;

    triedRef.current = true;
    let attempts = 0;
    const maxAttempts = 8;
    const interval = window.setInterval(() => {
      const video = previewRef.current?.querySelector<HTMLVideoElement>('[data-main-camera] video') ?? null;
      const ready = Boolean(video && video.videoWidth > 0 && video.videoHeight > 0);
      attempts += 1;
      if (ready) {
        window.clearInterval(interval);
        void takePicture({ silent: true });
      } else if (attempts >= maxAttempts) {
        window.clearInterval(interval);
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [busy, previewAvailable, robot.thumbnailUrl, takePicture]);

  const removePicture = async () => {
    setBusy('remove');
    try {
      await api.robots.deleteRobotThumbnail(robot.id);
      onRobotUpdated({ ...robot, thumbnailUrl: null });
      pushToast('Picture removed.', 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not remove the picture.', 'error', 3200);
    } finally {
      setBusy(null);
    }
  };

  return { fileInputRef, previewRef, busy, chooseFile, takePicture, removePicture };
}
