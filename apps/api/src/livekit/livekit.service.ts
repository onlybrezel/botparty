import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken, EgressClient, IngressClient, IngressInput, RoomServiceClient } from 'livekit-server-sdk';
import { EncodedFileOutput, EncodedFileType, S3Upload, TrackType } from '@livekit/protocol';
import { PrismaService } from '../prisma/prisma.service';
import { LiveRobots } from '../gateway/live-robots';
import { RedisService } from '../redis/redis.service';
import {
  resolveS3CompatibleStorageConfig,
  type S3CompatibleStorageConfig,
} from '../common/s3-compatible-storage';

type RobotWhipIngress = {
  type: 'WHIP';
  ingressId: string;
  url: string;
  streamKey: string;
  endpointUrl: string;
  participantIdentity?: string;
  participantName?: string;
  enableTranscoding: boolean;
};

export type RobotCameraIngress = RobotWhipIngress & {
  cameraId: string | null;
  isLive: boolean;
};

type RecordingTrackTarget = {
  cameraId: string | null;
  videoTrackId: string;
  audioTrackId: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTrimmedString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Longer than any video token is valid */
const ENDED_TOKEN_TTL_SEC = 60 * 60;

const endedKey = (room: string, prefix: string) => `video:ended:${room}:${prefix}`;

function readTokenClaims(token: string): { identity: string; room: string } {
  try {
    const claims: unknown = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
    const video = isRecord(claims) && isRecord(claims['video']) ? claims['video'] : {};
    return {
      identity: (isRecord(claims) && readTrimmedString(claims, 'sub')) || '',
      room: readTrimmedString(video, 'room') ?? '',
    };
  } catch {
    return { identity: '', room: '' };
  }
}

type ActiveRecordingSession = {
  egressId: string;
  cameraId: string | null;
  videoTrackId: string | null;
  audioTrackId: string | null;
  startedAt: string | null;
};

type RecordingStatus = {
  roomName: string;
  active: boolean;
  activeCount: number;
  egressId: string | null;
  startedAt: string | null;
  sessions: ActiveRecordingSession[];
};

@Injectable()
export class LivekitService {
  private readonly logger = new Logger(LivekitService.name);
  private readonly egressTimeoutMs = 12000;
  private readonly egressStopWaitMs = 12000;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly livekitUrl: string;
  private readonly livekitServiceUrl: string;
  private readonly roomService: RoomServiceClient;
  private readonly ingressService: IngressClient;
  private readonly egressService: EgressClient;

  constructor(
    @Inject(ConfigService)
    private readonly config: { get(key: string): unknown; getOrThrow(key: string): unknown },
    @Inject(PrismaService)
    private readonly prisma: { recording: Pick<PrismaService['recording'], 'create' | 'updateMany'> },
    @Inject(LiveRobots) private readonly live: Pick<LiveRobots, 'setRecording'>,
    @Inject(RedisService) private readonly redis: Pick<RedisService, 'mget' | 'set'>,
  ) {
    const readRequired = (key: string): string => {
      const value = config.getOrThrow(key);
      if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} must be a non-empty string`);
      return value;
    };
    this.apiKey = readRequired('LIVEKIT_API_KEY');
    this.apiSecret = readRequired('LIVEKIT_API_SECRET');
    this.livekitUrl = readRequired('LIVEKIT_URL');
    this.livekitServiceUrl = this.toLivekitServiceUrl(this.livekitUrl);
    this.roomService = new RoomServiceClient(
      this.livekitServiceUrl,
      this.apiKey,
      this.apiSecret,
    );
    this.ingressService = new IngressClient(
      this.livekitServiceUrl,
      this.apiKey,
      this.apiSecret,
    );
    this.egressService = new EgressClient(
      this.livekitServiceUrl,
      this.apiKey,
      this.apiSecret,
    );
  }

  /**
   * Generate a LiveKit token for a robot (publisher).
   * The robot publishes video + audio and subscribes to DataChannel commands.
   */
  async generateRobotToken(robotId: string, robotName: string): Promise<string> {
    const roomName = `robot-${robotId}`;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: `robot-${robotId}`,
      name: robotName,
      ttl: '15m',
    });

    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    this.logger.debug(`Generated robot token for room: ${roomName}`);
    return await at.toJwt();
  }

  /**
   * Generate a LiveKit token for a viewer. Viewers only watch; commands go through our own server.
   * `askedAt` is the time before the access rules were checked, see `mayJoin`.
   */
  async generateViewerToken(
    robotId: string,
    userId: string,
    username: string,
    askedAt: number,
  ): Promise<string> {
    const roomName = `robot-${robotId}`;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      // One per window, otherwise a second window ends the video in the first.
      identity: `${this.viewerIdentity(userId)}${askedAt}-${randomUUID()}`,
      name: username,
      ttl: '15m',
    });

    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });

    return await at.toJwt();
  }

  getLivekitUrl(): string {
    // LIVEKIT_PUBLIC_URL is the URL returned to browser clients.
    // Falls back to LIVEKIT_URL if not set.
    const publicUrl = this.config.get('LIVEKIT_PUBLIC_URL');
    return typeof publicUrl === 'string' ? publicUrl : this.livekitUrl;
  }

  async listRooms(names?: string[]) {
    return this.roomService.listRooms(names);
  }

  /** For banned users. Everyone else keeps watching after their turn. */
  async removeViewer(robotId: string, userId: string): Promise<void> {
    await this.endVideo(robotId, this.viewerIdentity(userId));
  }

  /** After a change of the access rules. Pages ask for a new token, which checks the new rules. */
  async removeViewers(robotId: string): Promise<void> {
    await this.endVideo(robotId, 'user-');
  }

  /**
   * LiveKit accepts a token until it expires, also from people who were removed. nginx therefore
   * asks here before every connection. Tokens from before the last change do not count any more.
   */
  async mayJoin(token: string): Promise<boolean> {
    const claims = readTokenClaims(token);
    const viewer = /^(user-.+:)(?:(\d+)-)?[^:]*$/.exec(claims.identity);
    // Robots, recordings and OBS cameras. LiveKit itself checks the signature.
    if (!viewer?.[1]) return true;
    const [everyone, person] = await this.redis.mget(
      endedKey(claims.room, 'user-'),
      endedKey(claims.room, viewer[1]),
    );
    return Number(viewer[2] ?? 0) > Math.max(Number(everyone ?? 0), Number(person ?? 0));
  }

  private async endVideo(robotId: string, prefix: string): Promise<void> {
    const endedAt = Date.now();
    await this.redis
      .set(endedKey(`robot-${robotId}`, prefix), String(endedAt), 'EX', ENDED_TOKEN_TTL_SEC)
      .catch((error: unknown) => {
        this.logger.error(`Old video tokens of ${robotId} stay valid: ${(error as Error).message}`);
      });
    // LiveKit answers late for someone who is leaving anyway. The old tokens are blocked already.
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<void>((resolve) => (timer = setTimeout(resolve, 1_000)));
    await Promise.race([this.removeParticipants(robotId, prefix), enough]);
    clearTimeout(timer);
    // Somebody may have been let in at the very moment of the change.
    setTimeout(() => void this.removeParticipants(robotId, prefix, endedAt), 3_000).unref();
  }

  /** Ends the video of a robot that lost its access. */
  async removeRobot(robotId: string): Promise<void> {
    await this.removeParticipants(robotId, 'robot-');
  }

  /** The colon separates user and window, so guest IDs must not contain one. */
  private viewerIdentity(userId: string): string {
    return `user-${userId.replace(/^guest:/, 'guest-')}:`;
  }

  private async removeParticipants(robotId: string, prefix: string, askedUntil = Infinity): Promise<void> {
    const roomName = `robot-${robotId}`;
    const participants = await this.safeListParticipants(roomName);
    await Promise.all(
      participants.map(async ({ identity }) => {
        const askedAt = Number(/:(\d+)-[^:]*$/.exec(identity)?.[1] ?? 0);
        if (identity.startsWith(prefix) && askedAt <= askedUntil) await this.removeParticipant(roomName, identity);
      }),
    );
  }

  private async removeParticipant(roomName: string, identity: string): Promise<void> {
    try {
      await this.roomService.removeParticipant(roomName, identity);
    } catch (error) {
      this.logger.debug(`${identity} is not in ${roomName}: ${(error as Error).message}`);
    }
  }

  /** After a restart we do not know yet whether a recording is running. */
  async refreshRecordingState(robotId: string): Promise<void> {
    await this.getRoomRecordingStatus(robotId).catch((error: unknown) => {
      this.logger.debug(`Recording state unknown for ${robotId}: ${(error as Error).message}`);
    });
  }

  async getRoomRecordingStatus(robotId: string): Promise<RecordingStatus> {
    const roomName = `robot-${robotId}`;
    const [rooms, activeEgress] = await Promise.all([
      this.roomService.listRooms([roomName]),
      this.withTimeout(
        this.egressService.listEgress({ roomName, active: true }),
        'list recording status',
      ),
    ]);

    const room = rooms.find((entry) => entry.name === roomName) ?? null;
    const participants = room ? await this.roomService.listParticipants(roomName) : [];
    const trackCameraLookup = this.buildTrackCameraLookup(participants);
    const status = this.toRecordingStatus(
      roomName,
      activeEgress,
      Boolean(room?.activeRecording),
      trackCameraLookup,
    );
    this.live.setRecording(robotId, status.active);
    return status;
  }

  async startRoomRecording(robotId: string, sessionId: string): Promise<RecordingStatus> {
    const roomName = `robot-${robotId}`;
    const rooms = await this.roomService.listRooms([roomName]);
    const room = rooms.find((entry) => entry.name === roomName) ?? null;
    if (!room) {
      throw new Error('Robot room is not active');
    }

    const activeEgress = await this.withTimeout(
      this.egressService.listEgress({ roomName, active: true }),
      'list active recording before start',
    );

    const participants = await this.roomService.listParticipants(roomName);
    const trackCameraLookup = this.buildTrackCameraLookup(participants);
    const targets = this.collectRecordingTargets(participants);
    if (targets.length === 0) {
      throw new Error('No published tracks available to record yet');
    }

    const activeVideoTrackIds = new Set(
      activeEgress
        .map((entry) => this.getTrackCompositeVideoTrackId(entry))
        .filter((trackId): trackId is string => Boolean(trackId)),
    );
    const pendingTargets = targets.filter((target) => !activeVideoTrackIds.has(target.videoTrackId));

    if (pendingTargets.length === 0) {
      return this.toRecordingStatus(roomName, activeEgress, true, trackCameraLookup);
    }

    const recordingObjectStorage = this._requireRecordingObjectStorageConfig();
    const created: Awaited<ReturnType<EgressClient['startTrackCompositeEgress']>>[] = [];
    for (const target of pendingTargets) {
      const objectKey = this.resolveRecordingObjectKey(roomName, target.cameraId, sessionId);
      const output = this.buildRecordingFileOutput(objectKey, recordingObjectStorage);

      const session = await this.withTimeout(
        this.egressService.startTrackCompositeEgress(roomName, output, {
          ...(target.audioTrackId === null ? {} : { audioTrackId: target.audioTrackId }),
          videoTrackId: target.videoTrackId,
        }),
        `start room recording${target.cameraId ? ` (${target.cameraId})` : ''}`,
      );
      created.push(session);
      this.live.setRecording(robotId, true);
      if (session.egressId) {
        await this.prisma.recording.create({
          data: {
            sessionId,
            robotId,
            cameraId: target.cameraId,
            egressId: session.egressId,
            objectKey,
            startedAt: new Date(),
          },
        });
      }
    }

    return this.toRecordingStatus(roomName, [...activeEgress, ...created], true, trackCameraLookup);
  }

  async stopRoomRecording(robotId: string): Promise<RecordingStatus> {
    const roomName = `robot-${robotId}`;
    const activeEgress = await this.withTimeout(
      this.egressService.listEgress({ roomName, active: true }),
      'list active recording before stop',
    );

    const egressIds = activeEgress.map((entry) => entry.egressId).filter((id): id is string => Boolean(id));

    await Promise.all(
      activeEgress
        .map((entry) => entry.egressId)
        .filter((entry): entry is string => Boolean(entry))
        .map((egressId) => this.withTimeout(this.egressService.stopEgress(egressId), 'stop room recording')),
    );

    await this.waitForActiveEgressCount(roomName, 0);
    this.live.setRecording(robotId, false);
    if (egressIds.length > 0) {
      await this.prisma.recording.updateMany({
        where: { egressId: { in: egressIds }, endedAt: null },
        data: { endedAt: new Date() },
      });
    }

    return this.toRecordingStatus(roomName, [], false, new Map());
  }

  async ensureRobotCameraWhipIngress(
    robotId: string,
    robotName: string,
    cameraId: string,
    cameraLabel?: string,
    enableTranscoding = false,
  ): Promise<RobotCameraIngress | null> {
    const normalizedCameraId = this.sanitizeCameraId(cameraId);
    if (!normalizedCameraId) {
      return null;
    }

    const roomName = `robot-${robotId}`;
    const participantIdentity = `robot-media:${robotId}:${normalizedCameraId}`;
    const participantName = cameraLabel?.trim()
      ? `${robotName} ${cameraLabel.trim()}`
      : `${robotName} ${normalizedCameraId}`;

    try {
      const existing = (await this.ingressService.listIngress({ roomName })).find(
        (entry) =>
          entry.inputType === IngressInput.WHIP_INPUT &&
          entry.participantIdentity === participantIdentity,
      );

      const mapped = existing
        ? this.mapRobotWhipIngress(
            await this.ingressService.updateIngress(existing.ingressId, {
              name: participantName,
              roomName,
              participantIdentity,
              participantName,
              participantMetadata: JSON.stringify({
                kind: 'robot-media',
                robotId,
                cameraId: normalizedCameraId,
              }),
              enableTranscoding,
            }),
          )
        : this.mapRobotWhipIngress(
            await this.ingressService.createIngress(IngressInput.WHIP_INPUT, {
              name: participantName,
              roomName,
              participantIdentity,
              participantName,
              participantMetadata: JSON.stringify({
                kind: 'robot-media',
                robotId,
                cameraId: normalizedCameraId,
              }),
              enableTranscoding,
            }),
          );

      if (!mapped) {
        return null;
      }

      return {
        ...mapped,
        cameraId: normalizedCameraId,
        isLive: await this.isParticipantLive(roomName, participantIdentity),
      };
    } catch (error) {
      this.logger.warn(
        `Failed to provision camera WHIP ingress for robot ${robotId}/${normalizedCameraId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  async listRobotCameraIngresses(robotId: string): Promise<RobotCameraIngress[]> {
    const roomName = `robot-${robotId}`;
    const [ingresses, participants] = await Promise.all([
      this.ingressService.listIngress({ roomName }),
      this.safeListParticipants(roomName),
    ]);

    const liveParticipants = new Set(
      participants
        .map((participant) => participant.identity?.trim())
        .filter((identity): identity is string => Boolean(identity)),
    );

    return ingresses
      .filter((entry) => entry.inputType === IngressInput.WHIP_INPUT)
      .map((entry) => {
        const mapped = this.mapRobotWhipIngress(entry);
        if (!mapped) {
          return null;
        }

        const cameraId = this.cameraIdFromParticipantIdentityForRobot(robotId, mapped.participantIdentity);
        return {
          ...mapped,
          cameraId,
          isLive: Boolean(mapped.participantIdentity && liveParticipants.has(mapped.participantIdentity)),
        } satisfies RobotCameraIngress;
      })
      .filter((entry): entry is RobotCameraIngress => Boolean(entry))
      .sort((left, right) => {
        const leftId = left.cameraId ?? '';
        const rightId = right.cameraId ?? '';
        return leftId.localeCompare(rightId);
      });
  }

  async deleteRobotCameraIngress(robotId: string, ingressId: string): Promise<string | null> {
    const roomName = `robot-${robotId}`;
    const existing = (await this.ingressService.listIngress({ roomName })).find(
      (entry) => entry.ingressId === ingressId,
    );
    if (!existing || existing.inputType !== IngressInput.WHIP_INPUT) {
      return null;
    }

    const participantIdentity = existing.participantIdentity?.trim() || '';
    const cameraId = this.cameraIdFromParticipantIdentityForRobot(robotId, participantIdentity);
    if (!cameraId) {
      // Keep the default robot ingress untouched.
      return null;
    }

    await this.ingressService.deleteIngress(ingressId);
    return cameraId;
  }

  private toLivekitServiceUrl(url: string): string {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'ws:') {
        parsed.protocol = 'http:';
      } else if (parsed.protocol === 'wss:') {
        parsed.protocol = 'https:';
      }
      return parsed.toString().replace(/\/$/, '');
    } catch {
      return url;
    }
  }

  mapRobotWhipIngress(info: unknown): RobotWhipIngress | null {
    if (!isRecord(info)) return null;
    const ingressId = readTrimmedString(info, 'ingressId');
    const url = readTrimmedString(info, 'url');
    const streamKey = readTrimmedString(info, 'streamKey');
    if (!ingressId || !url || !streamKey) {
      return null;
    }
    const participantIdentity = readTrimmedString(info, 'participantIdentity');
    const participantName = readTrimmedString(info, 'participantName');

    return {
      type: 'WHIP',
      ingressId,
      url,
      streamKey,
      endpointUrl: this.buildIngressEndpointUrl(url, streamKey),
      ...(participantIdentity === undefined ? {} : { participantIdentity }),
      ...(participantName === undefined ? {} : { participantName }),
      enableTranscoding: Boolean(info['enableTranscoding']),
    };
  }

  sanitizeCameraId(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (!normalized) {
      return '';
    }
    return normalized.replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
  }

  cameraIdFromParticipantIdentityForRobot(robotId: string, identity?: string): string | null {
    const normalized = identity?.trim();
    if (!normalized) {
      return null;
    }

    const prefix = `robot-media:${robotId}:`;
    if (normalized.toLowerCase().startsWith(prefix.toLowerCase())) {
      const cameraId = normalized.slice(prefix.length);
      if (cameraId && !/[\r\n\u2028\u2029]/.test(cameraId)) {
        return cameraId;
      }
    }

    if (normalized === `robot-media-${robotId}`) {
      return null;
    }

    return null;
  }

  private async safeListParticipants(roomName: string) {
    try {
      return await this.roomService.listParticipants(roomName);
    } catch {
      return [];
    }
  }

  private async isParticipantLive(roomName: string, participantIdentity: string): Promise<boolean> {
    const participants = await this.safeListParticipants(roomName);
    return participants.some((participant) => participant.identity === participantIdentity);
  }

  buildIngressEndpointUrl(baseUrl: string, streamKey: string): string {
    const normalizedBase = baseUrl.trim().replace(/\/+$/, '');
    const normalizedKey = streamKey.trim().replace(/^\/+/, '');
    if (!normalizedKey || normalizedBase.endsWith(`/${normalizedKey}`)) {
      return normalizedBase;
    }
    return `${normalizedBase}/${normalizedKey}`;
  }

  buildRecordingFileOutput(
    objectKey: string,
    objectStorage: S3CompatibleStorageConfig,
  ): EncodedFileOutput {
    return new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath: objectKey,
      disableManifest: true,
      output: {
        case: 's3',
        value: new S3Upload({
          accessKey: objectStorage.accessKeyId,
          secret: objectStorage.secretAccessKey,
          sessionToken: objectStorage.sessionToken ?? '',
          region: objectStorage.region,
          endpoint: objectStorage.endpoint ?? '',
          bucket: objectStorage.bucket,
          forcePathStyle: objectStorage.forcePathStyle,
          contentDisposition: `inline; filename="${objectKey}"`,
        }),
      },
    });
  }

  resolveRecordingObjectKey(roomName: string, cameraId: string | null, sessionId: string): string {
    const templateValue = this.config.get('LIVEKIT_RECORDING_OBJECT_KEY_TEMPLATE');
    const template = typeof templateValue === 'string' && templateValue.trim()
      ? templateValue.trim()
      : 'sessions/{session_id}/{camera_id}-{time}.mp4';
    return this.resolveRecordingTemplate(template, roomName, cameraId)
      .replaceAll('{session_id}', this.sanitizePathSegment(sessionId))
      // LiveKit would fill this in itself, but then we would not know the file name.
      .replaceAll('{time}', new Date().toISOString().slice(0, 19).replaceAll(':', ''))
      .split(/[\\/]+/)
      .filter(Boolean)
      .join('/');
  }

  resolveRecordingTemplate(template: string, roomName: string, cameraId: string | null): string {
    let resolvedTemplate = template;
    const roomSegment = roomName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const cameraSegment = cameraId ? this.sanitizePathSegment(cameraId) : '';

    if (cameraSegment && !resolvedTemplate.includes('{camera_id}')) {
      resolvedTemplate = resolvedTemplate.includes('{time}')
        ? resolvedTemplate.replace('{time}', `${cameraSegment}-{time}`)
        : resolvedTemplate.replace(/(\.mp4)$/i, `-${cameraSegment}$1`);
    }

    let resolved = resolvedTemplate
      .replaceAll('{room_name}', roomSegment)
      .replaceAll('{camera_id}', cameraSegment || 'default')
      .replace(/--+/g, '-')
      .replace(/-_+/g, '-');

    if (!cameraSegment) {
      resolved = resolved.replace(/-default(?=-\d{4}-\d{2}-\d{2}T\d{6}\.mp4$)/i, '');
    }

    return resolved;
  }

  private _recordingObjectStorageConfig(): S3CompatibleStorageConfig | null {
    return resolveS3CompatibleStorageConfig(this.config, 'LIVEKIT_RECORDINGS_S3_');
  }

  private _requireRecordingObjectStorageConfig(): S3CompatibleStorageConfig {
    const config = this._recordingObjectStorageConfig();
    if (!config) {
      throw new InternalServerErrorException('Recording object storage is not configured');
    }
    return config;
  }

  /** The robot client names its tracks "camera" (front) or "camera.<id>". */
  private cameraIdFromTrackName(name?: string): string | null {
    if (name === 'camera') return 'front';
    return name?.startsWith('camera.') ? name.slice('camera.'.length) : null;
  }

  private buildTrackCameraLookup(
    participants: Awaited<ReturnType<RoomServiceClient['listParticipants']>>,
  ): Map<string, string | null> {
    const lookup = new Map<string, string | null>();
    for (const participant of participants) {
      const cameraId = this.cameraIdFromParticipantIdentity(participant.identity);
      for (const track of participant.tracks) {
        const trackId = track.sid?.trim();
        if (!trackId) {
          continue;
        }
        lookup.set(trackId, cameraId ?? this.cameraIdFromTrackName(track.name));
      }
    }
    return lookup;
  }

  private collectRecordingTargets(
    participants: Awaited<ReturnType<RoomServiceClient['listParticipants']>>,
  ): RecordingTrackTarget[] {
    const audioTrackId =
      participants
        .flatMap((participant) => participant.tracks)
        .find((track) => track.type === TrackType.AUDIO && track.muted !== true)?.sid ?? null;

    const targets = participants
      .flatMap((participant) => {
        const cameraId = this.cameraIdFromParticipantIdentity(participant.identity);
        return participant.tracks
          .filter((track) => track.type === TrackType.VIDEO && track.muted !== true && Boolean(track.sid))
          .map((track) => ({
            cameraId: cameraId ?? this.cameraIdFromTrackName(track.name),
            videoTrackId: track.sid,
            audioTrackId,
          }));
      })
      .sort((left, right) => (left.cameraId ?? '').localeCompare(right.cameraId ?? ''));

    return targets;
  }

  toRecordingStatus(
    roomName: string,
    egressItems: unknown[],
    roomActiveRecording: boolean,
    trackCameraLookup: Map<string, string | null>,
  ): RecordingStatus {
    const sessions = egressItems
      .map((entry) => {
        if (!isRecord(entry)) return null;
        const egressId = readTrimmedString(entry, 'egressId');
        if (!egressId) {
          return null;
        }

        const request = isRecord(entry['request']) ? entry['request'] : null;
        const requestValue = request && isRecord(request['value']) ? request['value'] : null;
        const videoTrackId = request?.['case'] === 'trackComposite' && requestValue
          ? readTrimmedString(requestValue, 'videoTrackId') ?? null
          : null;
        const audioTrackId = request?.['case'] === 'trackComposite' && requestValue
          ? readTrimmedString(requestValue, 'audioTrackId') ?? null
          : null;
        return {
          egressId,
          cameraId: videoTrackId ? (trackCameraLookup.get(videoTrackId) ?? null) : null,
          videoTrackId,
          audioTrackId,
          startedAt: this.toIsoTimestamp(
            typeof entry['startedAt'] === 'bigint' || typeof entry['startedAt'] === 'number' ? entry['startedAt'] : undefined,
          ),
        } satisfies ActiveRecordingSession;
      })
      .filter((entry): entry is ActiveRecordingSession => Boolean(entry))
      .sort((left, right) => (left.cameraId ?? '').localeCompare(right.cameraId ?? ''));

    const current = sessions[0] ?? null;
    return {
      roomName,
      active: roomActiveRecording || sessions.length > 0,
      activeCount: sessions.length,
      egressId: current?.egressId ?? null,
      startedAt: current?.startedAt ?? null,
      sessions,
    };
  }

  getTrackCompositeVideoTrackId(entry: unknown): string | null {
    if (!isRecord(entry) || !isRecord(entry['request']) || entry['request']['case'] !== 'trackComposite') {
      return null;
    }
    return isRecord(entry['request']['value'])
      ? readTrimmedString(entry['request']['value'], 'videoTrackId') ?? null
      : null;
  }

  cameraIdFromParticipantIdentity(identity?: string | null): string | null {
    const normalized = identity?.trim();
    if (!normalized) {
      return null;
    }

    const prefixed = normalized.match(/^robot-media:[0-9a-f-]{36}:(.+)$/i);
    if (prefixed?.[1]) {
      return prefixed[1];
    }

    return normalized === 'robot-media' || normalized.startsWith('robot-') ? null : normalized;
  }

  sanitizePathSegment(value: string): string {
    return value.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^[-_.]+|[-_.]+$/g, '') || 'camera';
  }

  async waitForActiveEgressCount(roomName: string, expectedCount: number, timeoutMs = this.egressStopWaitMs): Promise<void> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const activeEgress = await this.withTimeout(
        this.egressService.listEgress({ roomName, active: true }),
        'wait for egress shutdown',
      );
      if (activeEgress.length === expectedCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error(`Timed out waiting for ${expectedCount} active recording egresses in ${roomName}`);
  }

  toIsoTimestamp(raw?: bigint | number | null): string | null {
    if (raw === null || raw === undefined) {
      return null;
    }

    const asBigInt = typeof raw === 'bigint' ? raw : BigInt(Math.trunc(raw));
    if (asBigInt <= 0n) {
      return null;
    }

    let millis: bigint;
    if (asBigInt > 9_999_999_999_999_999n) {
      // Most LiveKit timestamps are unix nanos.
      millis = asBigInt / 1_000_000n;
    } else if (asBigInt > 9_999_999_999_999n) {
      // Microseconds fallback.
      millis = asBigInt / 1_000n;
    } else if (asBigInt > 9_999_999_999n) {
      // Milliseconds fallback.
      millis = asBigInt;
    } else {
      // Seconds fallback.
      millis = asBigInt * 1000n;
    }

    const asNumber = Number(millis);
    if (!Number.isFinite(asNumber)) {
      return null;
    }

    return new Date(asNumber).toISOString();
  }

  async withTimeout<T>(promise: Promise<T>, action: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`LiveKit egress timeout (${action}) after ${this.egressTimeoutMs}ms`));
          }, this.egressTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
