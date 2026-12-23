import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const dataDir = resolve(root, '.data');
const secretDir = resolve(root, '.data/secrets');
const tlsDir = resolve(root, '.data/tls');
const invitationDir = resolve(root, '.data/invitations');
const adminPassword = randomBytes(48).toString('base64url');
const appPassword = randomBytes(48).toString('base64url');
const identityPassword = randomBytes(48).toString('base64url');
const endpointPassword = randomBytes(48).toString('base64url');
const apiToken = randomBytes(48).toString('base64url');
const authSecret = randomBytes(48).toString('base64url');
const workspaceId = randomUUID();
const databaseUrl = (user, password) => `postgresql://${user}:${encodeURIComponent(password)}@127.0.0.1:54329/veycord?sslmode=disable`;

const files = new Map([
  [resolve(secretDir, 'postgres_admin_password'), `${adminPassword}\n`],
  [resolve(root, '.env.ops'), [
    '# Privileged one-off setup/migration/invitation environment. Keep mode 0600; never pass to the app container.',
    `DATABASE_ADMIN_URL=${databaseUrl('postgres', adminPassword)}`,
    'DATABASE_ADMIN_ALLOW_LOCAL_INSECURE=true',
    'SENTINEL_ALLOW_LOCAL_DATABASE=true',
    `SENTINEL_APP_PASSWORD=${appPassword}`,
    `SENTINEL_AUTH_RUNTIME_PASSWORD=${identityPassword}`,
    `SENTINEL_ENDPOINT_DB_PASSWORD=${endpointPassword}`,
    'SENTINEL_PRIVATE_ENABLED=true',
    'SENTINEL_OPERATOR_API_ENABLED=false',
    'SENTINEL_AUTH_ENABLED=true',
    'SENTINEL_AUTH_ORIGIN=https://app.veycordsentinel.com',
    'SENTINEL_AUTH_ALLOW_LOCAL=false',
    `SENTINEL_AUTH_SECRET=${authSecret}`,
    `SENTINEL_WORKSPACE_ID=${workspaceId}`,
    `SENTINEL_AUTH_DATABASE_URL=${databaseUrl('sentinel_identity_app', identityPassword)}`,
    'SENTINEL_INVITE_FILE=/ops/invitations/college.json',
    'SENTINEL_INVITE_OUTPUT=/ops/invitations/college-link.json',
    '',
  ].join('\n')],
  [resolve(root, '.env.endpoint'), [
    '# Endpoint receiver only. Its database login can call three functions and read no table.',
    `SENTINEL_ENDPOINT_DATABASE_URL=${databaseUrl('sentinel_endpoint', endpointPassword)}`,
    'SENTINEL_ALLOW_LOCAL_DATABASE=true',
    '',
  ].join('\n')],
  [resolve(root, '.env.runtime'), [
    '# Runtime-only credentials. The application never receives database administrator or migration credentials.',
    'SENTINEL_PRIVATE_ENABLED=true',
    'SENTINEL_OPERATOR_API_ENABLED=false',
    'SENTINEL_COLLECTOR_ENABLED=false',
    'SENTINEL_ENDPOINTS_ENABLED=false',
    `SENTINEL_WORKSPACE_ID=${workspaceId}`,
    `SENTINEL_API_TOKEN=${apiToken}`,
    `DATABASE_URL=${databaseUrl('sentinel_app', appPassword)}`,
    'SENTINEL_ALLOW_LOCAL_DATABASE=true',
    'SENTINEL_AUTH_ENABLED=true',
    'SENTINEL_AUTH_ORIGIN=https://app.veycordsentinel.com',
    'SENTINEL_AUTH_ALLOW_LOCAL=false',
    `SENTINEL_AUTH_SECRET=${authSecret}`,
    `SENTINEL_AUTH_DATABASE_URL=${databaseUrl('sentinel_identity_app', identityPassword)}`,
    '# Optional signup email: add Cloudflare Email Sending credentials and Turnstile keys after provider setup.',
    '',
  ].join('\n')],
]);

async function ensurePrivateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Deployment directories must be real directories with mode 0700 or stricter');
}

const created = [];
try {
  await ensurePrivateDirectory(dataDir);
  await ensurePrivateDirectory(secretDir);
  await ensurePrivateDirectory(tlsDir);
  await ensurePrivateDirectory(invitationDir);
  for (const [path, content] of files) {
    const handle = await open(path, 'wx', 0o600);
    created.push(path);
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  process.stdout.write('Created private Veycord deployment secret files. Keep them on the VPS and out of Git.\n');
} catch {
  await Promise.all(created.map(path => unlink(path).catch(() => {})));
  process.stderr.write('Could not prepare deployment files. Check directory permissions and whether a secret file already exists. No existing file was overwritten.\n');
  process.exitCode = 1;
}
