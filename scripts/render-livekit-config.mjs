import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outputDirectory = resolve(process.argv[2] ?? '/output');
const secretDirectory = resolve(process.env.RUNTIME_SECRET_DIR ?? '/run/secrets');

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required to render LiveKit configuration`);
  return value;
}

function port(name) {
  const value = Number(required(name));
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${name} must be a port number`);
  return value;
}

function secret(name) {
  const value = readFileSync(resolve(secretDirectory, name), 'utf8').replace(/\r?\n$/, '');
  if (!value) throw new Error(`Secret file ${name} is empty`);
  return value;
}

const apiKey = required('LIVEKIT_API_KEY');
const apiSecret = secret('livekit_api_secret');
const redisPassword = secret('redis_password');
// Servers on the internet find their public address themselves. LIVEKIT_NODE_IP
// sets it by hand, for example for use on one computer or in a home network.
const nodeIp = process.env.LIVEKIT_NODE_IP?.trim();
const address = {
  ...(nodeIp ? { node_ip: nodeIp, use_external_ip: false } : { use_external_ip: true }),
  // Named in docker-compose.yml. With two networks on one port, connections fail otherwise.
  interfaces: { includes: ['media0'] },
};
const redis = { address: 'redis:6379', password: redisPassword };

const configurations = {
  'livekit.json': {
    port: 7880,
    rtc: {
      udp_port: port('LIVEKIT_UDP_PORT'),
      tcp_port: port('LIVEKIT_TCP_PORT'),
      ...address,
      // Recording and OBS run next to it and connect directly.
      advertise_internal_ip: true,
    },
    logging: { level: 'warn', pion_level: 'error' },
    room: { auto_create: true, empty_timeout: 300, max_participants: 1000 },
    redis,
    keys: { [apiKey]: apiSecret },
    ingress: { whip_base_url: required('LIVEKIT_WHIP_BASE_URL') },
  },
  'ingress.json': {
    api_key: apiKey,
    api_secret: apiSecret,
    ws_url: 'ws://livekit:7880',
    redis,
    // Its info messages contain the key of the camera.
    logging: { level: 'warn' },
    health_port: 9091,
    whip_port: 8080,
    rtc_config: { ...address, tcp_port: port('LIVEKIT_INGRESS_TCP_PORT'), udp_port: port('LIVEKIT_INGRESS_UDP_PORT') },
  },
  'egress.json': {
    api_key: apiKey,
    api_secret: apiSecret,
    ws_url: 'ws://livekit:7880',
    redis,
    log_level: 'warn',
    health_port: 9090,
  },
};

mkdirSync(outputDirectory, { recursive: true, mode: 0o755 });
for (const [name, configuration] of Object.entries(configurations)) {
  // The three images run under different users. Only they mount this volume.
  writeFileSync(resolve(outputDirectory, name), `${JSON.stringify(configuration, null, 2)}\n`, { mode: 0o644 });
}
console.log('Video server configuration written.');
