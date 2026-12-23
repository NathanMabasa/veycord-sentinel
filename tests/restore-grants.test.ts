import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

async function grantedFunctions() {
  const sources = [await read('db/identity/setup.ts'), await read('db/endpoint-setup.ts')];
  for (const dir of ['db/identity', 'db/migrations']) {
    for (const name of (await readdir(new URL(`../${dir}`, import.meta.url))).filter((file) => file.endsWith('.sql'))) sources.push(await read(`${dir}/${name}`));
  }
  const granted = new Map<string, string>();
  for (const source of sources) {
    for (const [, list, role] of source.matchAll(/GRANT EXECUTE ON FUNCTION ([\s\S]+?) TO (sentinel_[a-z_]+)/g)) {
      for (const signature of list.match(/[a-z_.]+\([^)]*\)/g) ?? []) {
        const schema = role !== 'sentinel_identity_app' ? 'public' : 'sentinel_identity';
        granted.set(signature.includes('.') ? signature : `${schema}.${signature}`, role);
      }
    }
  }
  return granted;
}

// Restore revokes PUBLIC execute on every definer function, so a function missing from its re-grant list silently breaks after a restore.
test('restore re-grants every function the migrations and identity setup grant to a runtime role', async () => {
  const restore = await read('db/restore.ts');
  const granted = await grantedFunctions();
  assert.ok(granted.size >= 15, 'the grant scan found too few functions to be trusted');
  for (const [signature, role] of granted) {
    assert.ok(restore.includes(`'${signature}'`), `${signature} (granted to ${role}) is missing from the restore re-grant list`);
  }
});
