import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Pool } from 'pg'
import type { EventInput } from '../server/data-model.js'
import { collectorTokenHash, newCollectorToken } from '../server/collector-contract.js'
import { PostgresStore, StoreQuotaError } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

test('a full workspace keeps noticing attacks, keeps its evidence and says so', async t => {
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId: fixture.workspaceId, allowLocalInsecure: true, identityEnabled: true })
  const plain = new URL(env.DATABASE_URL); plain.search = ''
  const appRole = new Pool({ connectionString: plain.toString(), ssl: false, max: 1 })
  t.after(async () => { await Promise.all([store.close(), appRole.end()]); await fixture.close() })

  async function workspace(maxEvents: number, apps = ['shop']) {
    const id = randomUUID(), hashes: Record<string, string> = {}
    await admin.query('INSERT INTO workspaces(id,name,max_events) VALUES ($1,$2,$3)', [id, 'Synthetic', maxEvents])
    for (const app of apps) {
      hashes[app] = collectorTokenHash(newCollectorToken())
      await admin.query("INSERT INTO collector_credentials(id,workspace_id,source,token_hash,expires_at) VALUES ($1,$2,$3,$4,now()+interval '1 day')", [randomUUID(), id, app, hashes[app]])
    }
    const inside = <T>(run: () => Promise<T>) => store.runInWorkspace(id, run)
    return {
      id, inside,
      send: (events: EventInput[], app = 'shop') => inside(() => store.ingestFromCollector(hashes[app], events, events.map(() => []))),
      /** Stored long ago, spread out so that they never made a finding. */
      fill: (count: number, kind: 'failed' | 'page', app = 'shop', age = '10 days') => admin.query(
        `INSERT INTO events(id,workspace_id,event_id,timestamp,received_at,event,source,host,severity,outcome,attributes,quota_bytes)
         SELECT gen_random_uuid(),$1,$3||'-'||$2||'-'||$5||'-'||n,now()-$5::interval+n*interval '1 second',now()-$5::interval+n*interval '1 second','Synthetic',$2,'host','low',$3,$4::jsonb,100 FROM generate_series(1,$6::int) n`,
        [id, app, kind === 'failed' ? 'failure' : 'success', JSON.stringify({ category: kind === 'failed' ? 'authentication' : 'web' }), age, count]),
      count: async (where = 'true') => (await admin.query(`SELECT count(*)::int AS n FROM events e WHERE workspace_id=$1 AND ${where}`, [id])).rows[0].n as number,
      alerts: async () => (await admin.query('SELECT rule_id,severity,email_state FROM finding_alerts WHERE workspace_id=$1 ORDER BY rule_id', [id])).rows,
    }
  }
  const failed = (count: number, source = 'shop'): EventInput[] => Array.from({ length: count }, () => ({ eventId: randomUUID(), timestamp: new Date().toISOString(), event: 'Sign-in failed', source, host: 'host', severity: 'medium', outcome: 'failure', attributes: { category: 'authentication' } }))
  const pages = (count: number, source = 'shop'): EventInput[] => Array.from({ length: count }, () => ({ eventId: randomUUID(), timestamp: new Date().toISOString(), event: 'Page', source, host: 'host', severity: 'low', attributes: {} }))

  await t.test('an attack on a full workspace still makes a finding and an alert', async () => {
    const full = await workspace(100); await full.fill(100, 'failed')
    const result = await full.send(failed(5))
    assert.deepEqual([result.accepted, result.findings], [5, 1])
    assert.equal(await full.count(), 100, 'the limit still holds')
    assert.equal(await full.count("e.received_at > now()-interval '1 hour'"), 5)
    assert.ok((await full.alerts()).some(item => item.rule_id === 'VC-008'))
    assert.equal((await full.send(pages(3))).accepted, 3, 'other events fit as well')
    const oldest = (await admin.query("SELECT min(received_at) < now()-interval '10 days' + interval '8 seconds' AS kept FROM events WHERE workspace_id=$1", [full.id])).rows[0].kept
    assert.equal(oldest, false, 'the oldest ones left first')
    const log = (await admin.query("SELECT details FROM audit_entries WHERE workspace_id=$1 AND details ? 'madeRoom'", [full.id])).rows
    assert.equal(log.length, 1, 'one row a day in the activity log'); assert.ok(log[0].details.deletedEvents >= 8)
  })

  await t.test('evidence, recent failed sign-ins and other events are never removed to make room', async () => {
    const full = await workspace(60); await full.fill(20, 'failed'); await full.fill(40, 'page')
    const [kept, linked] = (await admin.query("SELECT id FROM events WHERE workspace_id=$1 AND outcome='failure' ORDER BY received_at LIMIT 2", [full.id])).rows.map(row => row.id)
    await admin.query("INSERT INTO findings(id,workspace_id,event_uuid,rule_id,name,severity,technique_id,reason,evidence) VALUES (gen_random_uuid(),$1,$2,'VC-008','Synthetic','high','T1110','Synthetic','[]')", [full.id, kept])
    const caseId = randomUUID()
    await admin.query("INSERT INTO cases(id,workspace_id,title,note) VALUES ($1,$2,'Synthetic','')", [caseId, full.id])
    await admin.query("INSERT INTO case_activity(id,workspace_id,case_id,kind,summary,event_id) VALUES (gen_random_uuid(),$1,$2,'evidence','Synthetic',$3)", [full.id, caseId, linked])
    for (let round = 0; round < 3; round++) await full.send(pages(6))
    assert.equal(await full.count(`e.id IN ('${kept}','${linked}')`), 2)
    assert.equal(await full.count("e.outcome='success'"), 40)
    await assert.rejects(full.send(pages(1)), StoreQuotaError, 'nothing is left that may go')
    assert.equal(await full.count(), 60)

    const fresh = await workspace(20); await fresh.fill(20, 'failed', 'shop', '30 minutes')
    await assert.rejects(fresh.send(pages(1)), StoreQuotaError)
    assert.equal(await fresh.count(), 20, 'a sign-in that may still be part of an attack stays')
  })

  await t.test('an app at its own share makes room from its own events, not from others', async () => {
    const shared = await workspace(100, ['shop', 'blog']); await shared.fill(80, 'failed'); await shared.fill(10, 'failed', 'blog', '20 days')
    assert.equal((await shared.send(pages(4))).accepted, 4)
    assert.equal(await shared.count("e.source='shop'"), 80)
    assert.equal(await shared.count("e.source='blog'"), 10, 'older, but not from this app')

    const stolen = await workspace(100, ['shop', 'blog']); await stolen.fill(40, 'failed', 'blog', '20 days'); await stolen.fill(60, 'page')
    await assert.rejects(stolen.send(pages(1)), StoreQuotaError)
    assert.equal(await stolen.count("e.source='blog'"), 40, 'a stolen key cannot push out what another app recorded')

    const greedy = await workspace(100, ['shop', 'blog']); await greedy.fill(53, 'failed', 'blog'); await greedy.fill(47, 'page')
    assert.equal((await greedy.send(pages(3))).accepted, 3)
    await assert.rejects(greedy.send(pages(1)), StoreQuotaError)
    assert.equal(await greedy.count("e.source='blog'"), 50, 'an app gives way only down to an equal share')
    const log = (await admin.query("SELECT details FROM audit_entries WHERE workspace_id=$1 AND details ? 'madeRoom'", [greedy.id])).rows
    assert.deepEqual(log.map(row => row.details), [{ madeRoom: true, source: 'blog', deletedEvents: 3 }], 'the log says whose events went')
  })

  await t.test('an app above its equal share takes nothing from the others', async () => {
    const three = await workspace(90, ['shop', 'blog', 'news']); await three.fill(36, 'failed', 'blog', '20 days'); await three.fill(54, 'page')
    await assert.rejects(three.send(pages(1)), StoreQuotaError)
    assert.equal(await three.count("e.source='blog'"), 36)
  })

  await t.test('making room stays quick with very many findings and outdated statistics', async () => {
    const long = await workspace(60_000); await admin.query('ANALYZE'); await long.fill(60_000, 'failed')
    await admin.query("INSERT INTO findings(id,workspace_id,event_uuid,rule_id,name,severity,technique_id,reason,evidence) SELECT gen_random_uuid(),workspace_id,id,'VC-001','Synthetic','high','T1110','Synthetic','[]' FROM events WHERE workspace_id=$1 ORDER BY received_at DESC LIMIT 50000", [long.id])
    const started = Date.now()
    for (let round = 0; round < 8; round++) assert.equal((await long.send(pages(5))).accepted, 5)
    t.diagnostic(`eight deliveries took ${Date.now() - started} ms`)
    assert.ok(Date.now() - started < 8_000, `took ${Date.now() - started} ms`)
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM findings WHERE workspace_id=$1', [long.id])).rows[0].n, 50_000, 'removing an event would remove its finding')
  })

  await t.test('a second app that shrinks the first one\'s share does not stop it', async () => {
    const big = await workspace(60_000, ['shop', 'blog']); await big.fill(59_990, 'failed')
    assert.equal((await big.send(pages(5))).accepted, 5)
    assert.ok(await big.count() <= 48_000)
  })

  await t.test('all failed sign-ins that led to a finding stay', async () => {
    const attacked = await workspace(40)
    assert.equal((await attacked.send(failed(5))).findings, 1)
    await admin.query("UPDATE events SET received_at=received_at-interval '20 days',timestamp=timestamp-interval '20 days' WHERE workspace_id=$1", [attacked.id])
    const evidence = (await admin.query('SELECT id FROM events WHERE workspace_id=$1', [attacked.id])).rows.map(row => `'${row.id}'`).join()
    await attacked.fill(35, 'failed')
    await attacked.send(pages(20)); await attacked.send(pages(15))
    await assert.rejects(attacked.send(pages(1)), StoreQuotaError)
    assert.equal(await attacked.count(`e.id IN (${evidence})`), 5)
  })

  await t.test('a used-up share is not called a full workspace, and a held-back email is tried again', async () => {
    const shared = await workspace(100, ['shop', 'blog']); await shared.fill(80, 'page')
    await assert.rejects(shared.send(pages(1)), StoreQuotaError)
    assert.deepEqual((await shared.alerts()).map(item => item.rule_id), ['VC-STORAGE-SHARE'])
    const again = async (minutes: number) => {
      await admin.query("UPDATE finding_alerts SET email_state='skipped',last_seen_at=now()-make_interval(mins=>$2) WHERE workspace_id=$1", [shared.id, minutes])
      await assert.rejects(shared.send(pages(1)), StoreQuotaError)
      return (await shared.alerts()).map(item => item.email_state)
    }
    assert.deepEqual([await again(30), await again(61)], [['skipped'], ['pending']])
  })

  await t.test('people are warned before the space runs out, and once a day when something was refused', async () => {
    const nearly = await workspace(100); await nearly.fill(78, 'page')
    await nearly.send(pages(1)); assert.deepEqual(await nearly.alerts(), [])
    await nearly.send(pages(2)); await nearly.send(pages(1))
    assert.deepEqual(await nearly.alerts(), [{ rule_id: 'VC-STORAGE-LOW', severity: 'medium', email_state: 'pending' }])
    assert.deepEqual((await nearly.inside(() => store.summary())).storage, { percent: 82, refusedAt: null })
    await nearly.fill(18, 'page', 'shop', '9 days')
    for (let round = 0; round < 3; round++) await assert.rejects(nearly.send(pages(1)), StoreQuotaError)
    assert.deepEqual((await nearly.alerts()).map(item => `${item.rule_id} ${item.severity}`), ['VC-STORAGE-FULL high', 'VC-STORAGE-LOW medium'])
    const { percent, refusedAt } = (await nearly.inside(() => store.summary())).storage
    assert.equal(percent, 100); assert.ok(Date.now() - Date.parse(refusedAt!) < 60_000)
    const emails = (await store.claimFindingEmails(20)).filter(item => item.workspaceId === nearly.id)
    assert.deepEqual(emails.map(item => item.ruleId), ['VC-STORAGE-FULL', 'VC-STORAGE-LOW'])
  })

  await t.test('the application login can only make room in its own workspace, and only when it is full', async () => {
    const mine = await workspace(100), theirs = await workspace(50); await mine.fill(50, 'failed'); await theirs.fill(50, 'failed')
    await assert.rejects(appRole.query('DELETE FROM events'), { code: '42501' })
    await assert.rejects(appRole.query('UPDATE workspaces SET storage_refused_at=NULL'), { code: '42501' })
    const client = await appRole.connect()
    try {
      const room = (await client.query("SELECT * FROM public.make_room_for_events('shop',false,1000,1000000)")).rows
      assert.deepEqual(room, [], 'no workspace, nothing happens')
      await client.query('BEGIN'); await client.query("SELECT set_config('app.workspace_id',$1,true)", [mine.id])
      assert.deepEqual((await client.query("SELECT * FROM public.make_room_for_events('shop',false,1000,1000000)")).rows, [])
      await client.query('COMMIT')
    } finally { client.release() }
    assert.deepEqual([await mine.count(), await theirs.count()], [50, 50])
  })
})
