import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const readRepoFile = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('docker build context excludes secrets and local data at every depth', async () => {
  const lines = (await readRepoFile('.dockerignore')).split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  for (const pattern of ['.env', '.env.*', '**/.env', '**/.env.*', '.data', '**/.data', '.worktrees', '.sec-audit', '**/backups', '*.dump', '*.pgdump', '*.vybak', '**/.veycord-backup-*']) assert.ok(lines.includes(pattern), `${pattern} must be ignored`);
  const lastExclusion = Math.max(...['.env', '.env.*', '**/.env', '**/.env.*'].map((pattern) => lines.lastIndexOf(pattern)));
  for (const example of ['!.env.example', '!**/.env.example']) assert.ok(lines.indexOf(example) > lastExclusion, `${example} must come after every env exclusion`);
  assert.deepEqual(lines.filter((line) => line.startsWith('!')).sort(), ['!**/.env.example', '!.env.example']);
});

test('production dependency install runs no lifecycle scripts and base images are tracked for updates', async () => {
  const dockerfile = await readRepoFile('Dockerfile');
  const production = dockerfile.split(/^FROM /m).find((stage) => /AS production-dependencies/.test(stage)) ?? '';
  assert.match(production, /^RUN npm ci --omit=dev --ignore-scripts$/m);
  const lock = JSON.parse(await readRepoFile('package-lock.json')) as { packages: Record<string, { dev?: boolean; hasInstallScript?: boolean }> };
  assert.deepEqual(Object.entries(lock.packages).filter(([, entry]) => entry.hasInstallScript && !entry.dev).map(([name]) => name), []);
  const dependabot = await readRepoFile('.github/dependabot.yml');
  assert.match(dependabot, /- package-ecosystem: docker\n\s+directory: \/\n/);
  assert.match(dependabot, /- package-ecosystem: docker-compose\n\s+directory: \/infra\n/);
});

test('a deployment names the running image before it builds, so clean-up cannot remove the way back', async () => {
  const script = await readRepoFile('scripts/deploy-trial-app-update.sh');
  const order = ['sudo docker tag "$running_image" "$rollback_image"', 'build app\n', '\ndeploy_ok=1\n', 'rm -sf uptime-checker', 'docker image prune'].map((step) => script.indexOf(step));
  assert.ok(order.every((place, index) => place > (order[index - 1] ?? 0)), order.join());
});

test('no production service can use up the server memory, processes or disk with logs', async () => {
  const compose = await readRepoFile('infra/compose.production.yml');
  const services = compose.slice(compose.indexOf('services:\n') + 10, compose.indexOf('\nnetworks:\n')).split(/^ {2}(?=[a-z-]+:$)/m).slice(1);
  assert.deepEqual(services.map((service) => service.split(':')[0]), ['database', 'app', 'endpoint-receiver', 'uptime-checker', 'operations']);
  for (const service of services) for (const limit of [/^ {4}mem_limit: \d+m$/m, /^ {4}pids_limit: \d+$/m, /^ {8}max-size: "10m"$/m, /^ {8}max-file: "5"$/m]) assert.match(service, limit, service.split(':')[0]);
  const running = services.filter((service) => !service.startsWith('operations:')).reduce((total, service) => total + Number(/mem_limit: (\d+)m/.exec(service)![1]), 0);
  assert.ok(running <= 2560, 'the services that keep running must leave room on a 4 GB server for the system and other applications');
});

test('a failed deployment returns the accounts version, and database passwords are required last', async () => {
  const script = await readRepoFile('scripts/deploy-trial-app-update.sh');
  const order = ['accounts_version=$(', "trap '(( $? == 0 )) || restore_accounts_version' EXIT", 'run identity:setup', 'if (( deploy_ok == 0 )); then restore_accounts_version; fi', '\ndeploy_ok=1\n', 'bash scripts/require-database-passwords.sh'].map((step) => script.indexOf(step));
  assert.ok(order.every((place, index) => place > (order[index - 1] ?? 0)), order.join());
  assert.match(await readRepoFile('infra/compose.production.yml'), /POSTGRES_INITDB_ARGS: --auth-host=scram-sha-256/);
});

test('public files never name the server address or its operator account', async () => {
  for (const file of ['docs/RACKZAR-CLOUDFLARE-DEPLOYMENT.md', 'docs/SERVER-HARDENING.md']) {
    const text = await readRepoFile(file);
    assert.doesNotMatch(text, /veycord-admin|id_ed25519/, file);
    // Private, loopback and documentation ranges are fine.
    const addresses = (text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? []).filter((ip) => !/^(?:10|127|0|192\.168|172\.(?:1[6-9]|2\d|3[01])|192\.0\.2|198\.51\.100|203\.0\.113)\./.test(ip));
    assert.deepEqual(addresses, [], file);
  }
});

test('any failure after the accounts version is read puts that version back', async () => {
  const script = await readRepoFile('scripts/deploy-trial-app-update.sh');
  const part = script.slice(script.indexOf('accounts_sql() {'), script.indexOf('# Apply additive telemetry'));
  const run = (version: string, ending: string) => spawnSync('bash', ['-c', `set -Eeuo pipefail\nstub() { echo "$*" >&2; echo ${version}; }\nCOMPOSE=(stub)\n${part}\n${ending}`], { encoding: 'utf8' });
  const failed = run('12', 'false');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /DELETE FROM sentinel_identity\.schema_version WHERE version > 12/);
  assert.doesNotMatch(run('12', 'true').stderr, /DELETE/);
  assert.match(run('10', 'true').stderr, /no migration was run/);
});
