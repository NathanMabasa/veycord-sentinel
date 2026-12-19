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
