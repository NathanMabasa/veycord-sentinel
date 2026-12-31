import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('every production service drops the system rights it does not need', async () => {
  const compose = await readRepoFile('infra/compose.production.yml');
  const services = compose.slice(compose.indexOf('services:\n') + 10, compose.indexOf('\nnetworks:\n')).split(/^ {2}(?=[a-z-]+:$)/m).slice(1);
  for (const service of services) {
    const name = service.split(':')[0];
    assert.match(service, /^ {4}cap_drop:\n {6}- ALL$/m, name);
    assert.match(service, /^ {6}- no-new-privileges:true$/m, name);
    if (name !== 'database') assert.doesNotMatch(service, /cap_add/, name);
    const added = /^ {4}cap_add:\n((?: {6}- .+\n)+)/m.exec(service)?.[1].match(/[A-Z_]+/g) ?? [];
    assert.deepEqual([...added], name === 'database' ? ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID'] : [], name);
  }
});

test('a connector update is taken back when it does not reconnect, and a tunnel that is down is never called up to date', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'tunnel-update-'));
  try {
    const bin = join(folder, 'bin'), connector = join(folder, 'cloudflared'), running = join(folder, '77', 'exe');
    await mkdir(bin); await mkdir(join(folder, '77'));
    const script = (await readRepoFile('scripts/tunnel-update.sh')).replace('connector=/usr/bin/cloudflared', `connector=${connector}`).replace('keep=/var/lib/veycord-tunnel', `keep=${folder}/keep`).replace('processes=/proc', `processes=${folder}`).replace('(( EUID == 0 ))', 'true');
    const stubs: Record<string, string> = {
      'dpkg-query': `cat ${folder}/version`,
      'apt-get': `if [ "$2" = update ]; then [ "$NEXT" != offline ]; exit; fi\nprintf %s "$NEXT" > ${folder}/version\n[ "$NEXT" = 1 ] || { rm ${connector}; printf %s "$NEXT" > ${connector}; }`,
      systemctl: `case "$1" in show) echo 77 ;; restart) echo restart >> ${folder}/calls; cp ${connector} ${running} ;; esac`,
      timeout: 'shift; exec "$@"',
      ss: 'echo "LISTEN 0 4096 127.0.0.1:20241 0.0.0.0:* users:((\\"program\\",pid=$OWNER,fd=3))"',
      curl: `[ "$OWNER" != 77 ] || [ "$(cat ${running})" != broken ]`,
      readlink: `cmp -s ${connector} ${running} && echo /usr/bin/cloudflared || echo "/usr/bin/cloudflared (deleted)"`,
      sleep: 'true',
    };
    for (const [name, body] of Object.entries(stubs)) { await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`); await chmod(join(bin, name), 0o755); }
    const run = async (next: string, { onDisk = '1', inUse = '1', owner = '77' } = {}) => {
      await rm(connector, { force: true }); await rm(join(folder, 'keep'), { recursive: true, force: true });
      await writeFile(join(folder, 'version'), '1'); await writeFile(connector, onDisk); await writeFile(running, inUse); await writeFile(join(folder, 'calls'), '');
      const result = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NEXT: next, OWNER: owner } });
      const restarts = (await readFile(join(folder, 'calls'), 'utf8')).split('\n').filter(Boolean).length;
      return { said: result.stdout.trim(), warned: result.stderr, failed: result.status !== 0, restarts, program: await readFile(connector, 'utf8') };
    };
    const same = await run('1');
    assert.deepEqual([same.said, same.failed, same.restarts, same.program], ['TUNNEL-UP-TO-DATE 1', false, 0, '1'], same.warned);
    const newer = await run('2');
    assert.deepEqual([newer.said, newer.failed, newer.restarts, newer.program], ['TUNNEL-UPDATED 1 to 2', false, 1, '2'], newer.warned);
    const broken = await run('broken');
    assert.deepEqual([broken.failed, broken.restarts, broken.program], [true, 2, '1'], broken.warned);
    assert.match(broken.warned, /TUNNEL-RETURNED/);
    const offline = await run('offline');
    assert.deepEqual([offline.failed, offline.restarts, offline.program], [true, 0, '1'], 'a failed download fails the job and changes nothing');
    const installedEarlier = await run('1', { onDisk: 'broken' });
    assert.deepEqual([installedEarlier.failed, installedEarlier.restarts, installedEarlier.program], [true, 2, '1'], 'the program in use is the one to return to');
    const down = await run('1', { onDisk: 'broken', inUse: 'broken' });
    assert.deepEqual([down.failed, down.said], [true, ''], 'a tunnel that is down is not up to date');
    assert.match(down.warned, /TUNNEL-DOWN/);
    const faked = await run('1', { owner: '99' });
    assert.deepEqual([faked.failed, faked.said], [true, ''], 'an answer from another program does not count');
  } finally { await rm(folder, { recursive: true, force: true }); }
});
