import { e2ePassword } from './auth';

const SITE = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://127.0.0.1:3000';
const API = `${SITE}/api/v1`;

/** Puts a robot of e2e_owner online, without video. */
export async function startRobot(slug: string) {
  const call = async (method: string, path: string, data?: unknown, token?: string) => {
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
  };

  const { accessToken } = await call('POST', '/auth/login', {
    email: 'owner@botparty.test',
    password: e2ePassword(),
  });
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
  const heartbeat = setInterval(() => send('robot:heartbeat', {}), 10_000);

  return {
    id: String(robot.id),
    path: `/robot/e2e_owner/${slug}`,
    emptyRobotId: String(empty.id),
    async stop() {
      clearInterval(heartbeat);
      socket.close();
      await call('PUT', `/robots/${robot.id}`, { acl: { chatPauseSec: 0 } }, accessToken);
      await call('DELETE', `/robots/${empty.id}`, undefined, accessToken);
    },
  };
}
