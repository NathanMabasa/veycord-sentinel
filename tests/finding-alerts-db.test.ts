import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Pool } from 'pg'
import type { DetectionMatch, EventInput } from '../server/data-model.js'
import { PostgresStore } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

test('findings raise few alerts, in one workspace, and never repeat what an event says', async t => {
  const fixture = await identityFixture()
  const { admin, env, workspaceId } = fixture
  const changes: [string, { events?: number; work?: boolean }][] = []
  const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId, allowLocalInsecure: true, identityEnabled: true, onChange: (workspace, change) => { changes.push([workspace, change]) } })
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
  const alerts = async (user = 'owner-a', workspace = workspaceId) => as(user, workspace, () => store.findingAlerts())
  const event = (source: string, age = 0): EventInput => ({ eventId: randomUUID(), timestamp: new Date(Date.now() - age).toISOString(), event: 'secret-event-text', source, host: 'secret-host', user: 'secret-person', srcIp: '203.0.113.9', severity: 'high', attributes: {} })
  const match = (severity: DetectionMatch['severity'], ruleId: string): DetectionMatch => ({ ruleId, name: `Rule ${ruleId}`, severity, techniqueId: 'T1110', reason: 'Synthetic', evidence: ['secret-evidence'] })
  const send = (source: string, severity: DetectionMatch['severity'] = 'medium', { rule = 'VC-T1', count = 1, age = 0, workspace = workspaceId } = {}) =>
    store.runInWorkspace(workspace, () => store.ingest(Array.from({ length: count }, () => event(source, age)), Array.from({ length: count }, () => [match(severity, rule)])))
  const clear = () => admin.query('DELETE FROM finding_alerts; DELETE FROM finding_email_days')

  await t.test('one alert per rule, app and severity in six hours, with a running count', async () => {
    await clear() // The fixture starts with findings of its own.
    await send('shop', 'medium', { count: 3 }); await send('shop'); await send('shop', 'high'); await send('blog')
    await send('shop', 'low', { rule: 'VC-LOW' }); await send('old', 'high', { age: 25 * 3_600_000 })
    const { alerts: list, unread } = await alerts()
    assert.deepEqual(list.map(item => `${item.source} ${item.severity} ${item.count}`).sort(), ['blog medium 1', 'shop high 1', 'shop medium 4'])
    assert.equal(unread, 3)
    assert.doesNotMatch(JSON.stringify((await admin.query('SELECT * FROM finding_alerts')).rows), /secret|203\.0\.113/)
    await admin.query("UPDATE finding_alerts SET created_at=now()-interval '7 hours'")
    await send('shop')
    assert.equal((await alerts()).alerts.length, 4, 'after six hours it is news again')
    await clear()
    await Promise.all(Array.from({ length: 6 }, () => send('race')))
    assert.deepEqual((await alerts()).alerts.map(item => item.count), [6], 'deliveries at the same moment share one alert')
  })

  await t.test('an early, small attack cannot silence the alert for a real one', async () => {
    await clear(); await send('shop')
    await as('owner-a', workspaceId, async () => store.readFindingAlerts((await store.findingAlerts()).alerts[0].lastSeenAt))
    assert.equal((await alerts()).unread, 0)
    await new Promise(resolve => setTimeout(resolve, 5)); await send('shop')
    assert.deepEqual([(await alerts()).alerts.length, (await alerts()).unread], [1, 1], 'a repeat is new again under the bell')
    await admin.query("UPDATE findings SET status='resolved' WHERE workspace_id=$1", [workspaceId])
    await send('shop')
    assert.deepEqual((await alerts()).alerts.map(item => item.count), [1, 2], 'after everything was resolved it is a new alert, with its own email')
    await clear(); await as('owner-a', workspaceId, () => store.setFindingEmailLevel('off')); await send('held', 'high')
    await as('owner-a', workspaceId, () => store.setFindingEmailLevel('medium'))
    assert.equal((await store.claimFindingEmails(20)).length, 0)
    await send('held', 'high')
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.count), [2], 'an email held back earlier goes out with the next finding')
    await admin.query("UPDATE finding_alerts SET email_state='failed', email_attempts=3, email_lease_until=NULL")
    await send('held', 'high')
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.count), [3], 'an email that could not be delivered is tried again with the next finding')
    await clear(); await send('quiet', 'high'); for (let index = 0; index < 31; index++) await send(`noise-${index}`)
    assert.equal((await alerts()).alerts[0].severity, 'high', 'newer medium alerts do not push a new high one off the list')
    await admin.query("DELETE FROM audit_entries WHERE details ? 'findingEmails'")
  })

  await t.test('what a signed-in person adds, and a delivery that is undone, raise nothing', async () => {
    await clear(); changes.length = 0
    await as('owner-a', workspaceId, () => store.ingest([event('sample')], [[match('high', 'VC-T1')]]))
    assert.deepEqual(changes, [[workspaceId, { events: 1, work: true }]])
    changes.length = 0
    await as('owner-a', workspaceId, () => store.practiceAttack())
    assert.deepEqual([(await alerts()).alerts.length, changes.length], [0, 0])
  })

  await t.test('no workspace can see, raise, read or change the alerts of another', async () => {
    await clear(); await send('shop', 'high')
    const [mine] = (await alerts()).alerts
    assert.equal((await alerts('owner-b', other)).alerts.length, 0)
    const finding = (await admin.query('SELECT id FROM findings WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 1', [workspaceId])).rows[0].id
    const client = await appRole.connect()
    try {
      await client.query('BEGIN'); await client.query("SELECT set_config('app.workspace_id',$1,true)", [other])
      assert.equal((await client.query('SELECT public.raise_finding_alerts($1::uuid[]) AS n', [[finding]])).rows[0].n, 0)
      assert.equal((await client.query('SELECT 1 FROM finding_alerts')).rowCount, 0)
      await client.query('COMMIT')
    } finally { client.release() }
    assert.equal((await appRole.query('SELECT 1 FROM finding_alerts')).rowCount, 0, 'no workspace, no rows')
    for (const sql of ["UPDATE finding_alerts SET email_state='sent'", 'DELETE FROM finding_alerts', 'SELECT * FROM finding_email_days', "UPDATE workspaces SET finding_email_level='off'", "INSERT INTO finding_alert_reads VALUES (gen_random_uuid(),'x',now())"]) await assert.rejects(appRole.query(sql), { code: '42501' }, sql)
    assert.equal(await as('owner-b', workspaceId, () => store.readFindingAlerts(mine.lastSeenAt)), false)
    await as('owner-b', other, () => store.readFindingAlerts(mine.lastSeenAt))
    assert.equal((await alerts()).unread, 1)
    assert.equal(await as('viewer-a', workspaceId, () => store.readFindingAlerts(mine.lastSeenAt)), true)
    assert.deepEqual([(await alerts('viewer-a')).unread, (await alerts()).unread], [0, 1], 'reading is personal')
    for (const [user, workspace] of [['viewer-a', workspaceId], ['owner-b', workspaceId]]) assert.equal(await as(user, workspace, () => store.setFindingEmailLevel('off')), false)
    assert.equal((await alerts()).level, 'medium')
  })

  await t.test('the setting is recorded, and is asked again just before sending', async () => {
    await clear()
    await send('shop'); await send('shop', 'high')
    assert.equal(await as('owner-a', workspaceId, () => store.setFindingEmailLevel('high')), true)
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.severity), ['high'])
    await clear(); await send('late', 'high')
    assert.equal(await as('owner-a', workspaceId, () => store.setFindingEmailLevel('off')), true)
    assert.equal((await store.claimFindingEmails(20)).length, 0)
    assert.equal((await alerts()).alerts.length, 1, 'the bell still shows it')
    await as('owner-a', workspaceId, () => store.setFindingEmailLevel('medium'))
    const rows = (await admin.query("SELECT details FROM audit_entries WHERE details ? 'findingEmails' ORDER BY occurred_at")).rows
    assert.deepEqual(rows.map(row => `${row.details.previous}>${row.details.findingEmails}`), ['medium>high', 'high>off', 'off>medium'])
    await admin.query('UPDATE workspaces SET max_audit_entries=(SELECT count(*) FROM audit_entries WHERE workspace_id=$1) WHERE id=$1', [workspaceId])
    assert.equal(await as('owner-a', workspaceId, () => store.setFindingEmailLevel('off')), false, 'a full log cannot be used to turn emails off unseen')
    await admin.query("UPDATE workspaces SET finding_email_level='high' WHERE id=$1", [workspaceId])
    assert.equal(await as('owner-a', workspaceId, () => store.setFindingEmailLevel('medium')), true, 'a full log never stops anyone from turning emails up')
    await admin.query('UPDATE workspaces SET max_audit_entries=200000 WHERE id=$1', [workspaceId])
  })

  await t.test('emails can be reduced five times in 24 hours, also after a restart, and always turned up', async () => {
    await admin.query("DELETE FROM audit_entries WHERE details ? 'findingEmails'")
    const set = (level: 'off' | 'medium') => as('owner-a', workspaceId, () => store.setFindingEmailLevel(level))
    for (let index = 0; index < 5; index++) assert.deepEqual([await set('off'), await set('medium')], [true, true])
    assert.equal(await set('off'), false)
    assert.equal((await alerts()).level, 'medium')
    await admin.query("UPDATE audit_entries SET occurred_at=occurred_at-interval '25 hours' WHERE details ? 'findingEmails'")
    assert.deepEqual([await set('off'), await set('medium')], [true, true])
  })

  await t.test('emails are retried three times, never sent late, and capped', async () => {
    await clear(); await send('one'); await send('two')
    const [first, second] = await store.claimFindingEmails(20)
    assert.equal((await store.claimFindingEmails(20)).length, 0, 'an email being sent is not handed out twice')
    changes.length = 0
    await store.finishFindingEmail(first, 2); await store.finishFindingEmail(second, 0)
    assert.deepEqual(changes, [[workspaceId, { work: true }]])
    const wait = () => admin.query("UPDATE finding_alerts SET email_lease_until=now()-interval '1 second' WHERE email_state='pending'")
    for (let round = 0; round < 2; round++) { await wait(); const again = await store.claimFindingEmails(20); assert.deepEqual(again.map(item => item.id), [second.id]); await store.finishFindingEmail(second, 0) }
    await wait(); assert.equal((await store.claimFindingEmails(20)).length, 0)
    assert.equal((await alerts()).alerts.find(item => item.id === first.id)?.emailCount, 2)
    await clear(); await send('late'); await admin.query("UPDATE finding_alerts SET created_at=now()-interval '2 hours', last_seen_at=now()-interval '2 hours'")
    assert.equal((await store.claimFindingEmails(20)).length, 0, 'old news is not emailed')
    await clear(); for (let index = 0; index < 12; index++) await send(`app-${index}`)
    assert.equal((await store.claimFindingEmails(20)).length, 6, 'medium ones may use six of the ten a day')
    for (let index = 0; index < 6; index++) await send(`app-${index}`, 'high')
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.severity), Array(4).fill('high'), 'the last four are kept for high ones')
    await clear(); for (let index = 0; index < 8; index++) { await send('stolen', 'medium', { rule: `VC-M${index}` }); await send('stolen', 'high', { rule: `VC-H${index}` }) }
    await send('honest', 'high')
    const given = await store.claimFindingEmails(20)
    assert.deepEqual([given.filter(item => item.source === 'stolen').length, given.filter(item => item.source === 'honest').length], [6, 1], 'one app cannot use up the emails of the others')
    // Emailed yesterday and seen again today: no email was sent today, so today's allowance is untouched.
    await clear(); for (let index = 0; index < 6; index++) await send('nightly', 'high', { rule: `VC-N${index}` })
    await admin.query("UPDATE finding_alerts SET email_state='sent', email_attempts=1, emailed_at=now()-interval '1 day', email_count=1 WHERE source='nightly'")
    await send('nightly', 'high', { rule: 'VC-NEW' })
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.ruleId), ['VC-NEW'])
    await clear(); await send('honest', 'high'); await store.claimFindingEmails(20)
    for (let index = 0; index < 10; index++) await send(`more-${index}`, 'high')
    await store.claimFindingEmails(20)
    await send('theirs', 'high', { workspace: other })
    assert.deepEqual((await store.claimFindingEmails(20)).map(item => item.workspaceId), [other], 'another workspace is not affected')
    await admin.query('UPDATE finding_email_days SET sent=500 WHERE workspace_id=$1', [workspaceId])
    await send('theirs-2', 'high', { workspace: other }); await send('theirs-3', 'high', { workspace: other }); await send('theirs-4', 'high', { workspace: other })
    assert.equal((await store.claimFindingEmails(20)).length, 2, 'past the shared limit each workspace keeps three')
    await admin.query('INSERT INTO finding_alerts(id,workspace_id,rule_id,name,severity,source,first_seen_at,finding_count) SELECT gen_random_uuid(),$1,$2,$2,$3,n::text,now(),1 FROM generate_series(1,200) n', [workspaceId, 'VC-X', 'high'])
    const before = (await admin.query('SELECT count(*)::int AS n FROM finding_alerts WHERE workspace_id=$1', [workspaceId])).rows[0].n
    await send('made-up-name', 'high')
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM finding_alerts WHERE workspace_id=$1', [workspaceId])).rows[0].n, before, 'made-up app names cannot fill the table')
  })
})
