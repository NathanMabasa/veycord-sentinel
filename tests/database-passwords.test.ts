import assert from 'node:assert/strict'
import { execFile as execCallback } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { Client } from 'pg'
import { freePort } from './helpers/identity-fixture.js'

const execFile = promisify(execCallback)

/** The database is created the way the PostgreSQL image does it, and docker is replaced by a stand-in that runs the same commands here. */
test('production database logins need a password, and a wrong saved password changes nothing', { timeout: 60_000 }, async t => {
  try { await execFile('initdb', ['--version']) } catch {
    if (process.env.CI) throw new Error('PostgreSQL binaries required in CI')
    t.skip('PostgreSQL binaries unavailable'); return
  }
  // Short, because a socket path has a length limit.
  const temp = await mkdtemp(join(tmpdir(), 'vdp-')), data = join(temp, 'd'), port = await freePort()
  t.after(async () => { await execFile('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']).catch(() => {}); await rm(temp, { recursive: true, force: true }) })
  await writeFile(join(temp, 'pw'), 'admin-password')
  await execFile('initdb', ['--username=postgres', `--pwfile=${join(temp, 'pw')}`, '-D', data])
  await writeFile(join(data, 'pg_hba.conf'), `${await readFile(join(data, 'pg_hba.conf'), 'utf8')}\nhost all all all scram-sha-256\n`)
  await execFile('pg_ctl', ['-D', data, '-l', join(temp, 'log'), '-o', `-h 127.0.0.1 -p ${port} -c unix_socket_directories='${temp}'`, '-w', 'start'])
  const url = (password: string, database = 'veycord', user = 'postgres') => `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`
  const signsIn = async (password: string) => { const client = new Client({ connectionString: url(password) }); try { await client.connect(); return true } catch { return false } finally { await client.end().catch(() => {}) } }
  await execFile('createdb', ['-h', temp, '-p', String(port), '-U', 'postgres', 'veycord'])
  await execFile('psql', ['-h', temp, '-p', String(port), '-U', 'postgres', '-d', 'veycord', '-c', "CREATE ROLE sentinel_app LOGIN PASSWORD 'app-password'"])
  assert.equal(await signsIn('anything'), true, 'this is the gap: the image trusts every program on the server')

  const bin = join(temp, 'bin'); await mkdir(bin)
  await writeFile(join(bin, 'sudo'), `#!/usr/bin/env bash
args=()
while (( $# )); do case "$1" in database|app|operations|endpoint-receiver) service="$1"; shift; break ;; ps) exit 0 ;; --profile) shift 2 ;; *) shift ;; esac; done
for value in "$@"; do
  if [[ "$value" == /var/run/postgresql ]]; then value="${temp}"; fi
  if [[ "$value" == 54329 ]]; then value="${port}"; fi
  args+=("$value")
done
export PGDATA="${data}"
if [[ "$service" == operations ]]; then exec node "\${args[@]}"; fi
exec "\${args[@]}"
`)
  await chmod(join(bin, 'sudo'), 0o755)
  const run = (appPassword: string) => execFile('bash', ['scripts/require-database-passwords.sh'], { env: { PATH: `${bin}:${process.env.PATH}`, VEYCORD_SOURCE_DIR: process.cwd(), DATABASE_URL: url(appPassword, 'veycord', 'sentinel_app'), SENTINEL_AUTH_DATABASE_URL: '', DATABASE_ADMIN_URL: url('admin-password') } })
    .then(result => ({ ok: true, text: result.stdout }), (error: { stderr: string }) => ({ ok: false, text: error.stderr }))

  const before = await readFile(join(data, 'pg_hba.conf'), 'utf8')
  const refused = await run('outdated-password')
  assert.equal(refused.ok, false)
  assert.match(refused.text, /previous database login settings were restored/)
  assert.ok(!refused.text.includes('outdated-password'))
  assert.equal(await readFile(join(data, 'pg_hba.conf'), 'utf8'), before)
  assert.equal(await signsIn('anything'), true, 'the application keeps working')

  await writeFile(join(bin, 'cp'), '#!/bin/sh\nexit 1\n'); await chmod(join(bin, 'cp'), 0o755)
  assert.match((await run('app-password')).text, /nothing was changed/)
  assert.equal(await readFile(join(data, 'pg_hba.conf'), 'utf8'), before, 'a failed copy never touches the live settings')
  await rm(join(bin, 'cp'))

  const fixed = await run('app-password')
  assert.ok(fixed.ok, fixed.text)
  assert.equal(await signsIn('anything'), false)
  assert.equal(await signsIn('admin-password'), true)
  assert.match((await run('app-password')).text, /already need a password/)
  assert.equal((await run('outdated-password')).ok, false, 'a rerun tests the logins instead of trusting the file')
  await writeFile(join(data, 'pg_hba.conf'), 'local all all trust\n')
  assert.match((await run('app-password')).text, /settings are damaged/)
})
