// Keeps code, Docker Compose and .env.example in step:
// 1. A setting the API, the web app or the seed reads is passed on by Compose,
//    or is listed here as fixed in the code.
// 2. A setting in .env can really be set: it is documented and used.
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

// Read by the code, but deliberately not offered. The value in the code applies.
const fixedInCode = new Set([
  'AUTH_ACCESS_COOKIE_NAME', 'AUTH_COOKIE_SAMESITE', 'AUTH_COOKIE_SECURE', 'AUTH_CSRF_COOKIE_NAME',
  'AUTH_REFRESH_COOKIE_NAME', 'CADVISOR_URL', 'CLEANUP_INTERVAL_MS', 'CSP_EXTRA_CONNECT_ORIGINS',
  'CSP_EXTRA_IMG_ORIGINS', 'DATABASE_READ_URL', 'DATABASE_WRITE_URL', 'FASTIFY_BODY_LIMIT',
  'FEATURE_SUBSCRIPTIONS_ENABLED', 'INSTANCE_ID', 'LEDGER_RECONCILIATION_LOOKBACK_DAYS',
  'LIVEKIT_RECORDING_OBJECT_KEY_TEMPLATE', 'MAX_ACTIVE_QUEUE_ENTRIES_PER_USER',
  'MAX_CONCURRENT_LOGIN_REQUESTS', 'MAX_CONCURRENT_REQUESTS', 'MAX_WEBHOOKS_PER_ROBOT', 'OTEL_ENABLED',
  'OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_SERVICE_NAME', 'PASSWORD_RESET_TTL_SEC', 'PAYMENT_WEBHOOK_BODY_LIMIT',
  'PAYPAL_MAX_RETRIES', 'PAYPAL_REQUEST_TIMEOUT_MS', 'PAYPAL_RETRY_BASE_MS', 'PLATFORM_USER_ID',
  'RECORDING_SIGNED_URL_TTL_SEC', 'RECORDING_SIGNING_SECRET', 'REDIS_COMMAND_TIMEOUT_MS',
  'REDIS_CONNECT_TIMEOUT_MS', 'ROBOT_CLAIM_TOKEN_MAX_AGE_DAYS', 'ROBOT_JWT_EXPIRES_IN',
  'ROBOT_STREAM_KEY_MAX_AGE_DAYS', 'THROTTLE_LIMIT', 'THROTTLE_TTL', 'TRUST_PROXY',
]);
// Set by the tools themselves.
const fromTools = new Set(['ANALYZE', 'CI', 'NEXT_RUNTIME', 'NODE_ENV', 'npm_package_version']);
// Names in .env of older installations. They still work.
const earlierNames = new Set([
  'LIVEKIT_API_KEY', 'SEED_ADMIN_EMAIL', 'NEXT_PUBLIC_LEGAL_OPERATOR_NAME', 'NEXT_PUBLIC_LEGAL_OPERATOR_EMAIL',
  'NEXT_PUBLIC_LEGAL_OPERATOR_ADDRESS', 'NEXT_PUBLIC_LEGAL_OPERATOR_COUNTRY',
]);
// Used by the test scripts only.
const testsOnly = new Set([
  'API_SOURCE_DIR', 'APP_VERSION', 'PUBLIC_DEPLOYMENT', 'SEED_E2E_FIXTURES', 'WEB_SOURCE_DIR',
]);

const compose = read('docker-compose.yml');
const composeFiles = [compose, read('docker-compose.dev.yml')];

const passed = new Set();
for (const [, name] of compose.matchAll(/^\s+([A-Z][A-Z0-9_]*):(?:\s|$)/gm)) passed.add(name.replace(/_FILE$/, ''));

const secretLoader = read('docker/api/load-file-secrets.sh');
const interpolated = new Set(
  composeFiles.flatMap((text) => [...text.matchAll(/(?<!\$)\$\{([A-Z][A-Z0-9_]*)/g)].map(([, name]) => name)),
);

const sources = [
  ...globSync('apps/api/src/**/*.ts', { cwd: root }),
  ...globSync('apps/web/src/**/*.{ts,tsx}', { cwd: root }),
  'apps/web/next.config.ts', 'packages/prisma/seed.ts', 'packages/prisma/client.js',
].filter((file) => !/\.(spec|test)\.|\/openapi\/export-/.test(file));

const used = new Map();
for (const file of sources) {
  const source = read(file);
  for (const pattern of [
    /process\.env\??\.([A-Za-z_][A-Za-z0-9_]*)/g,
    /process\.env\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g,
    // config.get('NAME'), and helpers such as readNumberEnv(config, 'NAME', 5)
    /config(?:Service)?\??\.(?:get|getOrThrow)(?:<[^>]+>)?\(\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
    /\b\w*(?:Env|EnvLike|envFlag|BoundedInteger|Secret)\(\s*(?:[\w.[\]]+,\s*)?['"]([A-Z][A-Z0-9]*_[A-Z0-9_]+)['"]/g,
  ]) {
    for (const [, name] of source.matchAll(pattern)) used.set(name, file);
  }
}

const example = read('.env.example');
const documented = new Set([...example.matchAll(/^#?\s?([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name));
const scripts = ['ops.sh', 'setup-env.sh', 'scripts/backup-release.sh', 'scripts/restore-release.sh'].map(read).join('\n');

const problems = [];
for (const [name, file] of used) {
  if (!passed.has(name) && !fixedInCode.has(name) && !fromTools.has(name)) {
    problems.push(`${name} is read in ${file}, but docker-compose.yml does not pass it on.`);
  }
}
for (const name of passed) {
  if (compose.includes(`${name}_FILE: /run/secrets/`) && name !== 'POSTGRES_PASSWORD' && !new RegExp(`\\b${name}\\b`).test(secretLoader)) {
    problems.push(`${name}_FILE is set, but docker/api/load-file-secrets.sh does not read it.`);
  }
}
for (const name of interpolated) {
  if (!documented.has(name) && !earlierNames.has(name) && !testsOnly.has(name)) {
    problems.push(`${name} can be set for Docker Compose, but is missing in .env.example.`);
  }
}
for (const name of documented) {
  if (!interpolated.has(name) && !name.startsWith('COMPOSE_') && !new RegExp(`\\b${name}\\b`).test(scripts)) {
    problems.push(`${name} is in .env.example, but has no effect.`);
  }
}

if (problems.length > 0) {
  console.error(problems.sort().join('\n'));
  process.exit(1);
}
console.log(`Settings are in step: ${used.size} read by the code, ${documented.size} documented.`);
