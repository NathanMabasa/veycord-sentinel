import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const readRepoFile = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('docker build context excludes secrets and local data at every depth', async () => {
  const lines = (await readRepoFile('.dockerignore')).split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  for (const pattern of ['.env', '.env.*', '**/.env', '**/.env.*', '.data', '**/.data', '.worktrees', '.sec-audit']) assert.ok(lines.includes(pattern), `${pattern} must be ignored`);
  const lastExclusion = Math.max(...['.env', '.env.*', '**/.env', '**/.env.*'].map((pattern) => lines.lastIndexOf(pattern)));
  for (const example of ['!.env.example', '!**/.env.example']) assert.ok(lines.indexOf(example) > lastExclusion, `${example} must come after every env exclusion`);
  assert.deepEqual(lines.filter((line) => line.startsWith('!')).sort(), ['!**/.env.example', '!.env.example']);
});
