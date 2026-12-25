'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { VideoTrack, useRemoteParticipants, useRoomContext, useTracks, type TrackReference } from '@livekit/components-react';
import {
  Track,
  VideoQuality,
  type RemoteTrackPublication,
  type RemoteVideoTrack,
} from 'livekit-client';
import { Loader2, Maximize, Minimize, PictureInPicture2, Volume2, VolumeX } from 'lucide-react';
import { buildCameraTracks, readShowBoth, saveShowBoth, type StreamConfig } from './video-utils';

// A new list for every render would also make a new list of tracks every time.
const CAMERA_SOURCES = [{ source: Track.Source.Camera, withPlaceholder: false }];
const FIRST_PICTURE_MS = 15_000;
const PICTURE_BACK_MS = 8_000;
const CAMERA_RETRY_MS = 6_000;
// Without a pause the server ignores it.
const CAMERA_PAUSE_MS = 1_000;
const BUTTON =
  'inline-flex h-11 min-w-11 items-center justify-center rounded-lg bg-black/60 px-3 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-black/80';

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
  const tracks = useTracks(CAMERA_SOURCES, { onlySubscribed: false });
  const cameras = useMemo(
    () =>
      buildCameraTracks(
        tracks.filter((track): track is TrackReference => track.publication !== undefined),
        streamConfig,
      ),
    [streamConfig, tracks],
  );
  // The robot pauses its cameras while nobody is watching.
  const people = useRemoteParticipants({ updateOnlyOn: [] });
  const waking = cameras.length === 0 && people.some(({ identity }) => identity.startsWith('robot-'));
  const [chosenCameraId, setChosenCameraId] = useState<string | null>(null);
  const camera =
    cameras.find((entry) => entry.id === chosenCameraId)
    ?? cameras.find((entry) => entry.id === streamConfig?.activeCameraId)
    ?? cameras[0];
  const trackSid = camera?.trackRef.publication.trackSid;
  // The next camera is shown small in the corner.
  const [showBoth, setShowBoth] = useState(readShowBoth);
  const small = showBoth ? cameras[(cameras.findIndex((entry) => entry === camera) + 1) % cameras.length] : undefined;
  const smallCamera = small === camera ? undefined : small;
  const smallSid = smallCamera?.trackRef.publication.trackSid;
  const [playingSids, setPlayingSids] = useState<readonly string[]>([]);
  const isPlaying = trackSid !== undefined && playingSids.includes(trackSid);
  // The text stays until the large picture is there, also while a track or the small camera starts.
  const [wokeUp, setWokeUp] = useState(false);
  if (waking && !wokeUp) setWokeUp(true);
  if (isPlaying && wokeUp) setWokeUp(false);
  const [lateSid, setLateSid] = useState<string | null>(null);
  const hadPictureRef = useRef(false);

  const pausedSidRef = useRef<string | null>(null);

  // Only cameras on screen use bandwidth.
  useEffect(() => {
    for (const { trackRef } of cameras) {
      const publication = trackRef.publication as RemoteTrackPublication;
      if (publication.trackSid === pausedSidRef.current) continue;
      const visible = publication.trackSid === trackSid || publication.trackSid === smallSid;
      if (publication.isSubscribed !== visible) publication.setSubscribed(visible);
      if (visible) publication.setVideoQuality(VideoQuality.HIGH);
    }
    const onScreen = (sid: string) => sid === trackSid || sid === smallSid;
    // The same list when nothing changed, otherwise this would update forever.
    setPlayingSids((sids) => (sids.every(onScreen) ? sids : sids.filter(onScreen)));
  }, [cameras, trackSid, smallSid]);

  // Smallest possible delay, in browsers that support it.
  const videoTrack = camera?.trackRef.publication.videoTrack;
  const smallVideoTrack = smallCamera?.trackRef.publication.videoTrack;
  useEffect(() => {
    for (const track of [videoTrack, smallVideoTrack]) {
      const receiver = (track as (RemoteVideoTrack & { receiver?: RTCRtpReceiver }) | undefined)?.receiver;
      if (receiver && 'playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
    }
  }, [videoTrack, smallVideoTrack]);

  const onPlayingRef = useRef(onPlaying);
  const onVideoLostRef = useRef(onVideoLost);
  useEffect(() => {
    onPlayingRef.current = onPlaying;
    onVideoLostRef.current = onVideoLost;
  }, [onPlaying, onVideoLost]);
  const anyPlaying = playingSids.length > 0;
  useEffect(() => {
    if (anyPlaying) {
      hadPictureRef.current = true;
      onPlayingRef.current?.();
      return;
    }
    const timer = window.setTimeout(
      () => onVideoLostRef.current?.(),
      hadPictureRef.current ? PICTURE_BACK_MS : FIRST_PICTURE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [anyPlaying]);

  // One camera works, the other shows nothing: only that one is requested again.
  const stuckCamera = anyPlaying
    ? [camera, smallCamera].find((entry) => entry && !playingSids.includes(entry.trackRef.publication.trackSid))
    : undefined;
  const stuck = stuckCamera?.trackRef.publication as RemoteTrackPublication | undefined;
  useEffect(() => {
    if (!stuck) return;
    const resume = () => {
      if (pausedSidRef.current === null) return;
      pausedSidRef.current = null;
      stuck.setSubscribed(true);
    };
    let pause: number | undefined;
    const timer = window.setInterval(() => {
      setLateSid(stuck.trackSid);
      pausedSidRef.current = stuck.trackSid;
      stuck.setSubscribed(false);
      pause = window.setTimeout(resume, CAMERA_PAUSE_MS);
    }, CAMERA_RETRY_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(pause);
      resume();
    };
  }, [stuck]);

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
      {/* Always in the same order: swapping the two only changes their size, both keep playing. */}
      {cameras
        .filter((entry) => entry === camera || entry === smallCamera)
        .map((entry) => {
          const sid = entry.trackRef.publication.trackSid;
          return (
            <div
              key={sid}
              data-main-camera={entry === camera || undefined}
              className={
                entry === camera
                  ? 'h-full w-full'
                  : 'absolute right-2 top-2 z-10 aspect-video w-1/3 max-w-72 overflow-hidden rounded-lg border border-white/30 bg-black shadow-lg'
              }
            >
              <VideoTrack
                trackRef={entry.trackRef}
                onPlaying={() => setPlayingSids((sids) => (sids.includes(sid) ? sids : [...sids, sid]))}
                className="h-full w-full object-contain"
              />
              {entry !== camera && (
                <button
                  type="button"
                  onClick={() => setChosenCameraId(entry.id)}
                  className="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
                  aria-label={`Enlarge ${entry.label}`}
                  title={`Enlarge ${entry.label}`}
                />
              )}
            </div>
          );
        })}
      {!isPlaying && (
        <p className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-zinc-300">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {anyPlaying && camera && lateSid === trackSid
            ? `No picture from ${camera.label}. Retrying…`
            : wokeUp
              ? 'Waking up the camera…'
              : 'Loading video…'}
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
            <button
              type="button"
              aria-pressed={showBoth}
              onClick={() => {
                saveShowBoth(!showBoth);
                setShowBoth(!showBoth);
              }}
              className={`${BUTTON} ${showBoth ? 'border-white bg-white/25' : ''}`}
              aria-label="Show second camera"
              title="Show second camera"
            >
              <PictureInPicture2 className="h-4 w-4" />
            </button>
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
