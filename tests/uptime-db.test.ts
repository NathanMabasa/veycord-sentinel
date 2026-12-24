import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Pool } from 'pg'
import type { CheckResult } from '../server/uptime/checker.js'
import { PostgresStore } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

const up = (certificateExpiresAt: string | null = null): CheckResult => ({ outcome: 'up', ms: 80, status: 200, certificateExpiresAt })
const down: CheckResult = { outcome: 'down', reason: 'timeout', status: null, certificateExpiresAt: null }

test('uptime storage keeps workspaces apart and raises one alert per outage', async t => {
  const fixture = await identityFixture()
  const { admin, env, workspaceId } = fixture
  const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId, allowLocalInsecure: true, identityEnabled: true })
  const plain = new URL(env.DATABASE_URL); plain.search = ''
  const appRole = new Pool({ connectionString: plain.toString(), ssl: false, max: 1 })
  t.after(async () => { await Promise.all([store.close(), appRole.end()]); await fixture.close() })
  const other = randomUUID()
  await admin.query('INSERT INTO workspaces(id,name) VALUES ($1,$2)', [other, 'Other synthetic workspace'])
  for (const [id, workspace, role] of [['owner-a', workspaceId, 'admin'], ['viewer-a', workspaceId, 'viewer'], ['owner-b', other, 'admin']]) {
    await admin.query('INSERT INTO sentinel_identity."user"(id,name,email,"emailVerified") VALUES ($1,$1,$2,true)', [id, `${id}@example.test`])
    await admin.query('INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES ($1,$2,$3)', [id, workspace, role])
  }
  const as = <T>(user: string, workspace: string, run: () => Promise<T>) => store.runInWorkspace(workspace, () => store.runAsActor(user, run))
  const add = (user: string, workspace: string, host: string, path = '/') => { const id = randomUUID(); return as(user, workspace, () => store.addUptimeMonitor({ id, url: `https://${host}${path}`, host })).then(result => ({ id, result })) }
  const overview = (user = 'owner-a', workspace = workspaceId) => as(user, workspace, () => store.uptimeOverview())
  const due = () => admin.query("UPDATE uptime_monitors SET next_check_at=now()-interval '1 second'")
  const timing = async (id: string) => (await admin.query<{ minutes: number; free: boolean }>('SELECT round(extract(epoch FROM next_check_at-now())/60)::int AS minutes, lease IS NULL AND lease_until IS NULL AS free FROM uptime_monitors WHERE id=$1', [id])).rows[0]
  const check = async (id: string, result: CheckResult) => {
    await due()
    const item = (await store.claimUptimeChecks(50)).find(entry => entry.monitorId === id); assert.ok(item)
    await store.recordUptimeCheck(item, result)
    assert.equal((await timing(id)).free, true)
    await admin.query('UPDATE uptime_monitors SET lease=NULL, lease_until=NULL')
    return item
  }

  await t.test('only administrators change the list, and only in their own workspace', async () => {
    assert.equal((await add('viewer-a', workspaceId, 'a.example.com')).result, 'denied')
    assert.equal((await add('owner-b', workspaceId, 'a.example.com')).result, 'denied')
    const mine = await add('owner-a', workspaceId, 'a.example.com')
    assert.equal(mine.result, 'added')
    assert.equal((await add('owner-a', workspaceId, 'a.example.com')).result, 'duplicate')
    assert.equal((await overview('owner-b', other)).monitors.length, 0)
    for (const [user, workspace] of [['owner-b', other], ['owner-b', workspaceId], ['viewer-a', workspaceId]]) assert.equal(await as(user, workspace, () => store.removeUptimeMonitor(mine.id)), false)
    for (const sql of ["UPDATE uptime_monitors SET state='up'", 'DELETE FROM uptime_alerts', "INSERT INTO uptime_reads VALUES (gen_random_uuid(),'x',now())", 'SELECT email FROM sentinel_identity."user"']) await assert.rejects(appRole.query(sql), { code: '42501' }, sql)
    assert.equal((await appRole.query('SELECT 1 FROM uptime_monitors')).rowCount, 0, 'no workspace, no rows')
    assert.equal(await as('owner-a', workspaceId, () => store.removeUptimeMonitor(mine.id)), true)
    const actions = (await admin.query("SELECT action FROM audit_entries WHERE action LIKE 'uptime.%' ORDER BY occurred_at")).rows.map(row => row.action)
    assert.deepEqual(actions, ['uptime.added', 'uptime.removed'])
  })

  await t.test('limits hold per workspace and per website, even in a race', async () => {
    const sameHost = await Promise.all(Array.from({ length: 7 }, (_, index) => add('owner-a', workspaceId, 'same.example.com', `/${index}`)))
    assert.equal(sameHost.filter(item => item.result === 'added').length, 5)
    assert.ok(sameHost.every(item => ['added', 'host_limit'].includes(item.result)))
    const rest = await Promise.all(Array.from({ length: 7 }, (_, index) => add('owner-a', workspaceId, `h${index}.example.com`)))
    assert.equal(rest.filter(item => item.result === 'added').length, 5)
    await admin.query('DELETE FROM uptime_monitors')
    await admin.query("INSERT INTO uptime_monitors(id,workspace_id,url,host) SELECT gen_random_uuid(),$1,'https://busy.example.com/' || n,'busy.example.com' FROM generate_series(1,25) n", [workspaceId])
    assert.equal((await add('owner-b', other, 'busy.example.com', '/mine')).result, 'added', 'others cannot stop you watching your own website')
    assert.equal((await add('owner-b', other, 'busy.example.com', '/second')).result, 'host_limit')
    await admin.query('DELETE FROM uptime_monitors')
  })

  await t.test('two failures make one outage, one alert each way, and a slow answer after the lease is ignored', async () => {
    const { id } = await add('owner-a', workspaceId, 'shop.example.com')
    await check(id, up())
    assert.equal((await timing(id)).minutes, 5)
    await check(id, down)
    assert.equal((await timing(id)).minutes, 1, 'the second look comes a minute later')
    assert.deepEqual([(await overview()).monitors[0].state, (await overview()).alerts.length], ['failing', 0], 'one failure is not an outage')
    await check(id, down)
    const stale = await check(id, down)
    let view = await overview()
    assert.equal(view.monitors[0].state, 'down')
    assert.deepEqual(view.alerts.map(alert => alert.kind), ['down'], 'a continuing outage stays one alert')
    assert.deepEqual(view.monitors[0].days.map(day => [day.checks, day.downChecks]), [[4, 3]])
    await store.recordUptimeCheck(stale, up())
    assert.equal((await overview()).monitors[0].state, 'down', 'an old lease cannot change anything')
    await check(id, up())
    view = await overview()
    assert.deepEqual(view.alerts.map(alert => alert.kind), ['up', 'down'])
    assert.ok(view.monitors[0].outages[0].endedAt)
    await check(id, { outcome: 'unknown' })
    assert.equal((await overview()).monitors[0].state, 'up', 'a blind checker changes nothing')
    await check(id, down)
    await admin.query("UPDATE uptime_monitors SET last_checked_at=now()-interval '1 hour'")
    await check(id, down)
    assert.equal((await overview()).monitors[0].state, 'failing', 'a failure from before a long pause does not count')
  })

  await t.test('the certificate warning is sent once per certificate', async () => {
    const { id } = await add('owner-a', workspaceId, 'cert.example.com')
    const soon = new Date(Date.now() + 9 * 86_400_000).toISOString(), sooner = new Date(Date.now() + 5 * 86_400_000).toISOString()
    await check(id, up(new Date(Date.now() + 60 * 86_400_000).toISOString())); await check(id, up(soon)); await check(id, up(soon))
    for (let turn = 0; turn < 3; turn++) { await check(id, up(sooner)); await check(id, up(soon)) }
    assert.equal((await overview()).alerts.filter(alert => alert.kind === 'certificate').length, 1)
  })

  await t.test('reading alerts is personal', async () => {
    const before = await overview()
    assert.ok(before.unread > 0)
    const [newest, older] = before.alerts
    assert.equal(await as('owner-b', workspaceId, () => store.readUptimeAlerts(newest.id)), false)
    assert.equal(await as('owner-a', workspaceId, () => store.readUptimeAlerts(older.id)), true)
    assert.equal((await overview()).unread, 1, 'an alert that arrived later stays new')
    assert.equal(await as('owner-a', workspaceId, () => store.readUptimeAlerts(newest.id)), true)
    await as('owner-a', workspaceId, () => store.readUptimeAlerts(older.id))
    assert.equal((await overview()).unread, 0, 'reading never goes backwards')
    assert.equal((await overview('viewer-a')).unread, before.unread)
  })

  await t.test('a workspace with many waiting websites cannot push another one back', async () => {
    const ids = Array.from({ length: 6 }, () => randomUUID())
    await admin.query('UPDATE uptime_monitors SET lease=NULL, lease_until=NULL')
    await due()
    for (const [index, id] of ids.entries()) await admin.query("INSERT INTO uptime_monitors(id,workspace_id,url,host,next_check_at) VALUES ($1,$2,$3,$4,now()-interval '1 hour')", [id, other, `https://slow-${index}.example.com/`, `slow-${index}.example.com`])
    const claimed = await store.claimUptimeChecks(2)
    assert.deepEqual(new Set(claimed.map(item => item.workspaceId)), new Set([workspaceId, other]), 'each workspace gets one turn first')
    await admin.query('DELETE FROM uptime_monitors WHERE id=ANY($1)', [ids])
    await admin.query('UPDATE uptime_monitors SET lease=NULL, lease_until=NULL')
  })

  await t.test('claims are exclusive, and abandoned workspaces are not checked', async () => {
    await due()
    const [first, second] = await Promise.all([store.claimUptimeChecks(50), store.claimUptimeChecks(50)])
    assert.equal(first.length + second.length, 2)
    const [lost] = [...first, ...second]
    await admin.query("UPDATE uptime_monitors SET lease_until=now()-interval '1 second' WHERE id=$1", [lost.monitorId])
    const [again] = await store.claimUptimeChecks(50)
    assert.equal(again.monitorId, lost.monitorId, 'an abandoned check becomes due again')
    const lastChecked = async () => (await overview()).monitors.find(monitor => monitor.id === lost.monitorId)!.lastCheckedAt
    const before = await lastChecked()
    await store.recordUptimeCheck(lost, down)
    assert.equal(await lastChecked(), before, 'the answer that came too late is ignored')
    await admin.query('UPDATE uptime_monitors SET lease=NULL, lease_until=NULL')
    await admin.query('UPDATE sentinel_identity.memberships SET active=false WHERE workspace_id=$1', [workspaceId])
    assert.equal((await store.claimUptimeChecks(50)).length, 0)
    await admin.query('UPDATE sentinel_identity.memberships SET active=true WHERE workspace_id=$1', [workspaceId])
  })

  await t.test('emails are retried three times, never sent late, and capped per day', async () => {
    const pending = await store.claimUptimeEmails(20)
    assert.equal(pending.length, 3)
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'an email being sent is not handed out twice')
    await store.finishUptimeEmail(pending[0], 2)
    for (const email of pending.slice(1)) await store.finishUptimeEmail(email, 0)
    const wait = () => admin.query("UPDATE uptime_alerts SET email_lease_until=now()-interval '1 second' WHERE email_state='pending'")
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'a failed email waits before the next try')
    for (let round = 0; round < 2; round++) { await wait(); const again = await store.claimUptimeEmails(20); assert.equal(again.length, 2); for (const email of again) await store.finishUptimeEmail(email, 0) }
    await wait()
    assert.equal((await store.claimUptimeEmails(20)).length, 0)
    assert.equal((await overview()).alerts.find(alert => alert.id === pending[0].id)?.emailCount, 2)
    await admin.query('DELETE FROM uptime_monitors; DELETE FROM uptime_email_days')
    const insert = (id: string, count: number, age = '1 minute') => admin.query("INSERT INTO uptime_alerts(id,workspace_id,monitor_id,kind,created_at) SELECT gen_random_uuid(),m.workspace_id,m.id,'certificate',now()-$3::interval FROM uptime_monitors m, generate_series(1,$2) WHERE m.id=$1", [id, count, age])
    const sites = await Promise.all(Array.from({ length: 5 }, (_, index) => add('owner-a', workspaceId, `mail${index}.example.com`)))
    await insert(sites[0].id, 1, '2 hours')
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'old news is not emailed')
    await insert(sites[0].id, 8, '2 minutes'); await insert(sites[1].id, 1)
    assert.equal((await store.claimUptimeEmails(5)).length, 5, 'one flapping website gets five')
    assert.equal((await store.claimUptimeEmails(1)).length, 1, 'its skipped alerts do not hold up the next website')
    await insert(sites[1].id, 4); await insert(sites[2].id, 5); await insert(sites[3].id, 4)
    assert.equal((await store.claimUptimeEmails(20)).length, 13)
    await insert(sites[4].id, 5)
    assert.equal((await store.claimUptimeEmails(20)).length, 1, 'the workspace stops at exactly 20')
    const outage = (state: string, attempts: number) => { const id = randomUUID(); return admin.query("INSERT INTO uptime_outages(id,workspace_id,monitor_id,started_at,ended_at,reason) VALUES ($1,$2,$3,now()-interval '9 minutes',now(),'timeout')", [id, workspaceId, sites[2].id])
      .then(() => admin.query("INSERT INTO uptime_alerts(id,workspace_id,monitor_id,outage_id,kind,email_state,email_attempts) VALUES (gen_random_uuid(),$1,$2,$3,'down',$4,$5),(gen_random_uuid(),$1,$2,$3,'up','pending',0)", [workspaceId, sites[2].id, id, state, attempts])) }
    await outage('skipped', 0)
    assert.equal((await store.claimUptimeEmails(20)).length, 0)
    await outage('sent', 1)
    assert.deepEqual((await store.claimUptimeEmails(20)).map(item => item.kind), ['up'], 'an emailed outage always gets its ending')
    await as('owner-a', workspaceId, () => store.removeUptimeMonitor(sites[0].id))
    const fresh = await add('owner-a', workspaceId, 'fresh.example.com')
    await insert(fresh.id, 1)
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'removing a website gives no new allowance')
    const theirs = await add('owner-b', other, 'theirs.example.com')
    await insert(theirs.id, 1)
    assert.equal((await store.claimUptimeEmails(1)).length, 1, 'another workspace is not affected')
    await admin.query('UPDATE uptime_email_days SET sent=500 WHERE workspace_id=$1', [workspaceId])
    await insert(theirs.id, 1)
    assert.equal((await store.claimUptimeEmails(20)).length, 1, 'a noisy workspace cannot silence the first five alerts of another')
    await admin.query('UPDATE uptime_email_days SET sent=5 WHERE workspace_id=$1', [other])
    await insert(theirs.id, 1)
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'the installation has a limit of its own')
    await admin.query('UPDATE uptime_email_days SET sent=1500 WHERE workspace_id=$1', [workspaceId])
    await admin.query('UPDATE uptime_email_days SET sent=1 WHERE workspace_id=$1', [other])
    await insert(theirs.id, 1)
    assert.equal((await store.claimUptimeEmails(20)).length, 0, 'even reserved alerts stop before the shared sender is used up')
  })
})
