import { WS_EVENTS, WS_MIN_SUPPORTED_PROTOCOL_VERSION, WS_PROTOCOL_VERSION } from '@botparty/shared';
import type { JwtPayload } from '@botparty/shared';
import type { RobotsService } from '../robots/robots.service';
import type { WsClient } from './gateway-types';
import type { Restriction } from './live-robots';
import { roomJoinSchema } from './gateway-payloads';
import type { GatewayRuntimeSupport } from './gateway-runtime.support';

type RoomRuntimePort = Pick<
  GatewayRuntimeSupport,
  | 'broadcastToRoom'
  | 'clients'
  | 'isInRoom'
  | 'parseWsPayload'
  | 'resolveSocketUser'
  | 'rooms'
  | 'saveViewerCount'
  | 'viewerCount'
  | 'viewers'
> & {
  guestSockets: Pick<GatewayRuntimeSupport['guestSockets'], 'canJoin' | 'register' | 'unregister'>;
  logger: Pick<GatewayRuntimeSupport['logger'], 'warn'>;
};
type RoomRobotsPort = Pick<
  RobotsService,
  'getRecentChatMessages' | 'resolveGuestActorId' | 'resolveRoomAccessActorId' | 'validateRoomAccess'
>;

export interface RoomHandlerContext {
  getRestriction(robotId: string, userId: string, ip?: string): Promise<Restriction | null>;
  /** Loads what the join reply needs. The result reads status, emergency stop, recording and turn of that moment. */
  roomState(robotId: string): Promise<() => Record<string, unknown>>;
  /** The last connection of a user left the room */
  userLeft(robotId: string, userId: string): void;
}

export class RoomHandler {
  constructor(
    private readonly runtime: RoomRuntimePort,
    private readonly robotsService: RoomRobotsPort,
    private readonly ctx: RoomHandlerContext,
  ) {}

  async handleJoin(client: WsClient, data: unknown) {
    const parsed = this.runtime.parseWsPayload(client, data, roomJoinSchema, 'Invalid room join payload');
    if (!parsed) return;

    this.leaveRoom(client);

    const { robotId } = parsed;
    const roomAccessToken = parsed.roomAccessToken ?? undefined;
    const accessToken = parsed.accessToken?.trim();
    let user: JwtPayload | null;
    try {
      user = await this.runtime.resolveSocketUser(accessToken, client.cookieHeader);
    } catch (err) {
      this.runtime.logger.warn(`Failed to validate websocket auth for ${client.id}: ${(err as Error).message}`);
      this.sendError(client, 'Failed to validate session token');
      return;
    }

    if (!user && parsed.signedIn) {
      this.sendError(client, 'Invalid session token');
      return;
    }
    if (!user && !this.runtime.guestSockets.canJoin(client)) {
      this.sendError(client, 'Too many guests from this network. Sign in to enter.');
      return;
    }

    let userId: string;
    if (user) {
      userId = user.sub;
    } else {
      // The page knows itself by this ID and uses it for the video and all other requests.
      const granted = this.robotsService.resolveGuestActorId(parsed.guestSessionId ?? undefined)
        ?? await this.robotsService.resolveRoomAccessActorId(robotId, roomAccessToken);
      userId = granted?.startsWith('guest:') ? granted : `guest:${client.id.replace(/-/g, '').slice(0, 16)}`;
    }

    if (!(await this.robotsService.validateRoomAccess({ robotId, actorId: userId, roomAccessToken }))) {
      this.sendError(client, 'Room access verification required');
      return;
    }

    const restriction = await this.ctx.getRestriction(robotId, userId, client.remoteIp);
    if (restriction?.action === 'BAN') {
      client.send(JSON.stringify({ event: WS_EVENTS.MOD_BAN, data: { ...restriction, userId } }));
      return;
    }

    // The connection may have closed, or joined another room, while we were checking.
    if (!this.runtime.clients.has(client.id) || client.watchingRobotId) return;

    client.userId = userId;
    client.username = user
      ? user.username || `User-${userId.slice(0, 6)}`
      : `Guest-${userId.slice('guest:'.length, 'guest:'.length + 6)}`;
    client.role = user?.role;
    client.isGuest = !user;
    client.authAccessToken = user ? accessToken : undefined;
    client.joinedAt = Date.now();
    client.watchingRobotId = robotId;
    client.roomAccessToken = roomAccessToken;
    if (!user) this.runtime.guestSockets.register(client);

    const isFirstConnection = !this.runtime.isInRoom(robotId, userId);
    const room = this.runtime.rooms.get(robotId) ?? new Set<string>();
    room.add(client.id);
    this.runtime.rooms.set(robotId, room);
    this.runtime.saveViewerCount(robotId);
    if (isFirstConnection) {
      this.runtime.broadcastToRoom(
        robotId,
        WS_EVENTS.PRESENCE_JOIN,
        { userId, username: client.username },
        client.id,
      );
    }

    client.send(JSON.stringify({
      event: WS_EVENTS.PRESENCE_UPDATE,
      data: { viewers: this.runtime.viewers(robotId) },
    }));
    for (const entry of await this.robotsService.getRecentChatMessages(robotId)) {
      client.send(JSON.stringify({ event: WS_EVENTS.CHAT_MESSAGE, data: { ...entry, historical: true } }));
    }
    if (restriction) {
      client.send(JSON.stringify({ event: WS_EVENTS.MOD_TIMEOUT, data: { ...restriction, userId } }));
    }

    // Read last and sent at once: this client already gets the news of the room, and nothing older may follow it.
    const state = await this.ctx.roomState(robotId);
    if (client.watchingRobotId !== robotId) return;
    client.send(JSON.stringify({
      event: WS_EVENTS.ROOM_JOIN,
      data: {
        ok: true,
        viewerCount: this.runtime.viewerCount(robotId),
        protocolVersion: WS_PROTOCOL_VERSION,
        minProtocolVersion: WS_MIN_SUPPORTED_PROTOCOL_VERSION,
        clientProtocolVersion: parsed.protocolVersion,
        ...state(),
      },
    }));
  }

  /** Sends away everyone who may no longer be here and returns the users among them. */
  async removeRefused(robotId: string): Promise<string[]> {
    const refused = new Set<string>();
    await Promise.all([...this.runtime.clients.values()].map(async (client) => {
      const { roomAccessToken, userId } = client;
      if (client.watchingRobotId !== robotId || !userId) return;
      if (await this.robotsService.validateRoomAccess({ robotId, actorId: userId, roomAccessToken })) return;
      if (client.watchingRobotId !== robotId) return;
      this.leaveRoom(client);
      this.sendError(client, 'Room access verification required');
      if (!client.isGuest) refused.add(userId);
    }));
    return [...refused].filter((userId) => !this.runtime.isInRoom(robotId, userId));
  }

  leaveRoom(client: WsClient) {
    const robotId = client.watchingRobotId;
    if (!robotId) return;

    client.watchingRobotId = undefined;
    this.runtime.guestSockets.unregister(client);
    const room = this.runtime.rooms.get(robotId);
    room?.delete(client.id);
    if (room?.size === 0) this.runtime.rooms.delete(robotId);
    this.runtime.saveViewerCount(robotId);

    if (!client.userId || this.runtime.isInRoom(robotId, client.userId)) return;
    this.runtime.broadcastToRoom(robotId, WS_EVENTS.PRESENCE_LEAVE, {
      userId: client.userId,
      username: client.username,
    });
    this.ctx.userLeft(robotId, client.userId);
  }

  private sendError(client: WsClient, message: string) {
    client.send(JSON.stringify({ event: WS_EVENTS.ERROR, data: { message } }));
  }
}
