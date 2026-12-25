import { e2ePassword } from './auth';

const SITE = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://127.0.0.1:3000';
const API = `${SITE}/api/v1`;

async function call(method: string, path: string, data?: unknown, token?: string) {
  const response = await fetch(API + path, {
    method,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    headers: {
      Origin: SITE,
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const signInAs = (name: string) =>
  call('POST', '/auth/login', { email: `${name}@botparty.test`, password: e2ePassword() });

/** Asks for a video token and does not use it yet. */
export async function askForVideo(robotId: string, name: string) {
  const { accessToken } = await signInAs(name);
  const { token } = await call('POST', `/livekit/token/viewer/${robotId}?control=false`, {}, accessToken);
  return `${SITE.replace(/^http/, 'ws')}/rtc?access_token=${token}&protocol=15`;
}

/** The name in the game comes from here. */
export async function askForArenaTicket(name: string): Promise<string> {
  const { accessToken } = await signInAs(name);
  return (await call('POST', '/arena/ticket', {}, accessToken)).ticket;
}

export function videoOpens(address: string) {
  return new Promise<boolean>((resolve) => {
    const socket = new WebSocket(address);
    socket.onopen = () => {
      socket.close();
      resolve(true);
    };
    socket.onerror = () => resolve(false);
  });
}

/** Puts a robot of e2e_owner online, without video. */
export async function startRobot(slug: string) {
  const { accessToken } = await signInAs('owner');
  const robot = await call('GET', `/robots/e2e_owner/${slug}`);
  const { claimToken } = await call('POST', `/robots/${robot.id}/regenerate-token`, {}, accessToken);
  // A second robot without buttons, only its owner sees it.
  const empty = await call('POST', '/robots', { name: 'Empty Robot' }, accessToken);

  const { robotAuthToken } = await call('POST', '/robots/claim', { claimToken, deviceKey: `e2e-${robot.id}` });
  const socket = new WebSocket(`${SITE.replace(/^http/, 'ws')}/ws`);
  const send = (event: string, data: unknown) => socket.send(JSON.stringify({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => send('robot:claim', { robotAuthToken, protocolVersion: 1 });
    socket.onerror = () => reject(new Error('The robot could not connect.'));
    socket.onmessage = ({ data }) => {
      const { event, data: body } = JSON.parse(String(data));
      if (event === 'robot:claim' && body.success) resolve();
      if (event === 'error') reject(new Error(String(body.message)));
    };
  });
  const alive = () => {
    send('robot:heartbeat', {});
    // Without a picture and a received command the robot may not become public again.
    send('robot:telemetry', { cameraFrames: 1, commandsReceived: 1 });
  };
  alive();
  const heartbeat = setInterval(alive, 10_000);

  return {
    id: String(robot.id),
    path: `/robot/e2e_owner/${slug}`,
    emptyRobotId: String(empty.id),
    async stop() {
      const open = { visibility: 'PUBLIC', accessMode: 'OPEN', acl: { chatPauseSec: 0 } };
      await call('POST', `/robots/${robot.id}/emergency-stop-tested`, {}, accessToken);
      await call('PUT', `/robots/${robot.id}`, open, accessToken);
      clearInterval(heartbeat);
      socket.close();
      await call('DELETE', `/robots/${empty.id}`, undefined, accessToken);
    },
  };
}
