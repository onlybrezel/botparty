'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { VideoTrack, useRoomContext, useTracks, type TrackReference } from '@livekit/components-react';
import {
  Track,
  VideoQuality,
  type RemoteTrackPublication,
  type RemoteVideoTrack,
} from 'livekit-client';
import { Maximize, Minimize, Volume2, VolumeX } from 'lucide-react';
import { buildCameraTracks, type StreamConfig } from './video-utils';

const FIRST_PICTURE_MS = 15_000;
const PICTURE_BACK_MS = 8_000;
const BUTTON =
  'inline-flex h-11 min-w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 px-3 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-black/80';

export function VideoRenderer({
  streamConfig,
  isMuted,
  onToggleMuted,
  onPlaying,
  onVideoLost,
  isFullscreen,
  onToggleFullscreen,
}: {
  streamConfig: StreamConfig;
  isMuted: boolean;
  onToggleMuted: () => void;
  onPlaying?: () => void;
  onVideoLost?: () => void;
  isFullscreen: boolean;
  onToggleFullscreen?: () => void;
}) {
  const room = useRoomContext();
  // Also the cameras that are not on screen: those are unsubscribed below.
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }], {
    onlySubscribed: false,
  });
  const cameras = useMemo(
    () =>
      buildCameraTracks(
        tracks.filter((track): track is TrackReference => track.publication !== undefined),
        streamConfig,
      ),
    [streamConfig, tracks],
  );
  const [chosenCameraId, setChosenCameraId] = useState<string | null>(null);
  const camera =
    cameras.find((entry) => entry.id === chosenCameraId)
    ?? cameras.find((entry) => entry.id === streamConfig?.activeCameraId)
    ?? cameras[0];
  const trackSid = camera?.trackRef.publication.trackSid;
  const [playingSid, setPlayingSid] = useState<string | null>(null);
  const isPlaying = trackSid !== undefined && playingSid === trackSid;
  const hadPictureRef = useRef(false);

  // Only the camera on screen uses bandwidth.
  useEffect(() => {
    for (const { trackRef } of cameras) {
      const publication = trackRef.publication as RemoteTrackPublication;
      const visible = publication.trackSid === trackSid;
      if (publication.isSubscribed !== visible) publication.setSubscribed(visible);
      if (visible) publication.setVideoQuality(VideoQuality.HIGH);
    }
  }, [cameras, trackSid]);

  // Smallest possible delay, in browsers that support it.
  const videoTrack = camera?.trackRef.publication.videoTrack;
  useEffect(() => {
    const receiver = (videoTrack as (RemoteVideoTrack & { receiver?: RTCRtpReceiver }) | undefined)?.receiver;
    if (receiver && 'playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
  }, [videoTrack]);

  const onVideoLostRef = useRef(onVideoLost);
  useEffect(() => {
    onVideoLostRef.current = onVideoLost;
  }, [onVideoLost]);
  useEffect(() => {
    if (isPlaying) return;
    const timer = window.setTimeout(
      () => onVideoLostRef.current?.(),
      hadPictureRef.current ? PICTURE_BACK_MS : FIRST_PICTURE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isPlaying]);

  // Browsers only play sound after the visitor touched the page.
  useEffect(() => {
    const startAudio = () => void room.startAudio().catch(() => undefined);
    startAudio();
    window.addEventListener('pointerdown', startAudio, { passive: true });
    window.addEventListener('keydown', startAudio);
    return () => {
      window.removeEventListener('pointerdown', startAudio);
      window.removeEventListener('keydown', startAudio);
    };
  }, [room]);

  return (
    <>
      {camera && (
        <VideoTrack
          key={trackSid}
          trackRef={camera.trackRef}
          onPlaying={() => {
            hadPictureRef.current = true;
            setPlayingSid(trackSid ?? null);
            onPlaying?.();
          }}
          className="h-full w-full object-contain"
        />
      )}
      {!isPlaying && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-zinc-300">
          Loading video…
        </p>
      )}

      <div className="absolute inset-x-2 bottom-2 z-10 flex items-center gap-2">
        {cameras.length > 1 && (
          <div role="group" aria-label="Camera" className="flex min-w-0 flex-wrap gap-2">
            {cameras.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={entry.id === camera?.id}
                onClick={() => setChosenCameraId(entry.id)}
                className={`${BUTTON} ${entry.id === camera?.id ? 'border-white bg-white/25' : ''}`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={onToggleMuted}
          className={`${BUTTON} ml-auto`}
          aria-label={isMuted ? 'Turn sound on' : 'Turn sound off'}
          title={isMuted ? 'Turn sound on' : 'Turn sound off'}
        >
          {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        {onToggleFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            className={BUTTON}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        )}
      </div>
    </>
  );
}
