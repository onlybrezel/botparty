'use client';

import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';
import { DisconnectReason } from 'livekit-client';
import { useState } from 'react';
import { VideoRenderer } from './livekit/video-renderer';
import { readMuted, saveMuted, type StreamConfig } from './livekit/video-utils';

const ROOM_OPTIONS = { adaptiveStream: true, dynacast: true, disconnectOnPageLeave: true };

interface Props {
  token: string;
  livekitUrl: string;
  streamConfig?: StreamConfig;
  volumeStorageKey?: string;
  onPlaying?: () => void;
  /** No picture for too long, or the connection to the video is gone. */
  onStreamStalled?: () => void;
  /** The same person opened this robot in another tab. */
  onOpenElsewhere?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

export function LiveKitPlayer({
  token,
  livekitUrl,
  streamConfig,
  volumeStorageKey = 'botparty:stream-volume',
  onPlaying,
  onStreamStalled,
  onOpenElsewhere,
  isFullscreen = false,
  onToggleFullscreen,
}: Props) {
  const [isMuted, setIsMuted] = useState(() => readMuted(volumeStorageKey));
  return (
    <LiveKitRoom
      token={token}
      serverUrl={livekitUrl}
      options={ROOM_OPTIONS}
      video={false}
      audio={false}
      className="relative h-full w-full"
      onDisconnected={(reason) => {
        if (reason === DisconnectReason.CLIENT_INITIATED) return;
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) onOpenElsewhere?.();
        else onStreamStalled?.();
      }}
    >
      <RoomAudioRenderer volume={isMuted ? 0 : 1} muted={isMuted} />
      <VideoRenderer
        streamConfig={streamConfig}
        isMuted={isMuted}
        onToggleMuted={() => {
          saveMuted(volumeStorageKey, !isMuted);
          setIsMuted(!isMuted);
        }}
        {...(onPlaying ? { onPlaying } : {})}
        {...(onStreamStalled ? { onVideoLost: onStreamStalled } : {})}
        isFullscreen={isFullscreen}
        {...(onToggleFullscreen ? { onToggleFullscreen } : {})}
      />
    </LiveKitRoom>
  );
}
