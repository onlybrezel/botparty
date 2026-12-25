import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ARENA,
  decodeArenaInput,
  type ArenaClientMessage,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { Room, type Guest } from './room.js';
import { ArenaWorld } from './world.js';

const PORT = Number(process.env['ARENA_PORT'] ?? 4177);
const HOST = process.env['ARENA_HOST'] ?? '127.0.0.1';
const MAX_ROOMS = Number(process.env['ARENA_MAX_ROOMS'] ?? 4);
const MAX_GUESTS = Number(process.env['ARENA_MAX_GUESTS'] ?? 200);
const ORIGINS = (process.env['ARENA_ORIGINS'] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
const MESSAGES_PER_SECOND = 90;

const NAMES = ['Bolt', 'Widget', 'Turbo', 'Cog', 'Fuse', 'Piston', 'Pixel', 'Socket', 'Servo', 'Chip', 'Beacon', 'Magnet'];

await ArenaWorld.load();
const rooms: Room[] = [];
let nextRoom = 1;
let nextName = Math.floor(Math.random() * NAMES.length);

function openRoom(): Room {
  const room = new Room(nextRoom++);
  rooms.push(room);
  return room;
}

class Connection implements Guest {
  readonly name: string;
  readonly member: boolean;
  room: Room;
  alive = true;
  private messages = 0;

  constructor(
    private readonly socket: WebSocket,
    request: IncomingMessage,
  ) {
    // Only nginx can reach this server. It sets the header after the API confirmed the account.
    const account = String(request.headers['x-arena-name'] ?? '');
    this.member = /^[\w-]{1,32}$/.test(account);
    this.name = this.member ? account : `${NAMES[nextName++ % NAMES.length]} ${10 + Math.floor(Math.random() * 90)}`;
    const match = Number(new URL(request.url ?? '/', 'http://arena').searchParams.get('match'));
    this.room =
      rooms.find((room) => room.id === match) ?? rooms.find((room) => room.freeSeats > 0) ?? rooms[0] ?? openRoom();
    this.room.enter(this);
    socket.on('pong', () => (this.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => this.room.exit(this));
    socket.on('message', (data, binary) => {
      this.messages += 1;
      if (this.messages > MESSAGES_PER_SECOND) return;
      if (binary) {
        const input = decodeArenaInput(new Uint8Array(data as Buffer));
        if (input) this.room.input(this, input);
      } else {
        this.command((data as Buffer).toString('utf8'));
      }
    });
  }

  send(message: ArenaServerMessage): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(message));
  }

  sendSnapshot(bytes: Uint8Array): void {
    // A slow connection skips pictures instead of falling further behind.
    if (this.socket.readyState === this.socket.OPEN && this.socket.bufferedAmount < 4096) this.socket.send(bytes);
  }

  everySecond(): void {
    this.messages = 0;
  }

  ping(): void {
    if (!this.alive) {
      this.socket.terminate();
      return;
    }
    this.alive = false;
    this.socket.ping();
  }

  private command(text: string): void {
    let message: ArenaClientMessage;
    try {
      message = JSON.parse(text) as ArenaClientMessage;
    } catch {
      return;
    }
    if (message?.t === 'leave') this.room.stand(this);
    if (message?.t === 'join') this.join();
    if (message?.t === 'say') this.room.say(this, message.phrase);
  }

  private join(): void {
    if (this.room.sit(this)) return;
    const other = rooms.find((room) => room.freeSeats > 0) ?? (rooms.length < MAX_ROOMS ? openRoom() : null);
    if (!other) {
      this.send({ t: 'full' });
      return;
    }
    this.room.exit(this);
    this.room = other;
    other.enter(this);
    other.sit(this);
  }
}

const connections = new Set<Connection>();
const http = createServer((request, response) => {
  const ok = request.url === '/health';
  response.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
  response.end(JSON.stringify(ok ? { status: 'ok', rooms: rooms.length, guests: connections.size } : {}));
});
const sockets = new WebSocketServer({
  server: http,
  path: '/arena/ws',
  maxPayload: 256,
  verifyClient: ({ origin }: { origin: string }) =>
    connections.size < MAX_GUESTS && (ORIGINS.length === 0 || ORIGINS.includes(origin)),
});
sockets.on('connection', (socket, request) => {
  const connection = new Connection(socket, request);
  connections.add(connection);
  socket.on('close', () => connections.delete(connection));
});

let next = performance.now();
const loop = setInterval(() => {
  const now = performance.now();
  // After a long pause the game goes on from here instead of catching up.
  if (now - next > 250) next = now;
  while (next <= now) {
    for (const room of rooms) if (room.guests.size > 0) room.step();
    next += 1000 / ARENA.tickRate;
  }
}, 4);

const everySecond = setInterval(() => {
  for (const connection of connections) connection.everySecond();
  for (let index = rooms.length - 1; index > 0; index -= 1) {
    const room = rooms[index];
    if (room?.guests.size !== 0) continue;
    room.close();
    rooms.splice(index, 1);
  }
}, 1000);
const heartbeat = setInterval(() => {
  for (const connection of connections) connection.ping();
}, 15_000);

function stop(): void {
  clearInterval(loop);
  clearInterval(everySecond);
  clearInterval(heartbeat);
  for (const socket of sockets.clients) socket.close(1001);
  http.close();
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

http.listen(PORT, HOST, () => console.log(`Arena listening on ${HOST}:${PORT}`));
