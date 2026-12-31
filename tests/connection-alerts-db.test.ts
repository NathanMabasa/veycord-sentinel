import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Pool } from 'pg'
import { findingMessage } from '../server/finding-alerts.js'
import { PostgresStore } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

test('people hear when an app goes quiet or its key ends, once, and only then', async t => {
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const changes: string[] = []
  const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId: fixture.workspaceId, allowLocalInsecure: true, identityEnabled: true, onChange: workspace => { changes.push(workspace) } })
  const plain = new URL(env.DATABASE_URL); plain.search = ''
  const appRole = new Pool({ connectionString: plain.toString(), ssl: false, max: 1 })
  t.after(async () => { await Promise.all([store.close(), appRole.end()]); await fixture.close() })

  async function workspace() {
    const id = randomUUID()
    await admin.query("INSERT INTO workspaces(id,name) VALUES ($1,'Synthetic')", [id])
    const hours = (value: number | null) => value === null ? null : new Date(Date.now() + value * 3_600_000)
    return {
      id,
      /** Times are in hours from now. `days` is on how many of the last seven days before the last contact it sent something. */
      app: async (source: string, { contact = 0 as number | null, days = 7, ends = 60 * 24, made = -30 * 24, revoked = false } = {}) => {
        const key = randomUUID()
        await admin.query('INSERT INTO collector_credentials(id,workspace_id,source,token_hash,created_at,expires_at,revoked_at,window_start) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [key, id, source, randomBytes(32).toString('hex'), hours(made), hours(ends), revoked ? new Date() : null, hours(contact)])
        if (contact !== null) await admin.query(`INSERT INTO events(id,workspace_id,event_id,timestamp,received_at,event,source,host,severity,attributes,quota_bytes)
          SELECT gen_random_uuid(),$1,$2::text||n,$3::timestamptz-n*interval '1 day',$3::timestamptz-n*interval '1 day','secret-event-text',$4,'secret-host','low','{}',100 FROM generate_series(0,$5::int-1) n`, [id, key, hours(contact), source, days])
        return key
      },
      alerts: async () => (await admin.query('SELECT rule_id,source,severity,email_state FROM finding_alerts WHERE workspace_id=$1 ORDER BY source,rule_id', [id])).rows.map(row => `${row.source} ${row.rule_id} ${row.severity} ${row.email_state}`),
    }
  }
  const watch = () => store.raiseConnectionAlerts()
  const clear = async () => { for (const table of ['finding_alerts', 'finding_email_days', 'collector_credentials']) await admin.query(`DELETE FROM ${table}`) }
  await clear() // The fixture starts with keys and findings of its own.

  await t.test('how long an app may be quiet depends on how often it normally sends', async () => {
    const w = await workspace()
    await w.app('daily', { contact: -37 }); await w.app('daily-ok', { contact: -35 })
    await w.app('workdays', { contact: -73, days: 5 }); await w.app('workdays-ok', { contact: -71, days: 5 })
    await w.app('rare', { contact: -169, days: 1 }); await w.app('rare-ok', { contact: -167, days: 3 })
    await w.app('never-used', { contact: null }); await w.app('switched-off', { contact: -37, revoked: true }); await w.app('long-gone', { contact: -20 * 24 })
    await watch()
    assert.deepEqual(await w.alerts(), ['daily VC-APP-QUIET high pending', 'rare VC-APP-QUIET medium pending', 'workdays VC-APP-QUIET medium pending'])
    assert.equal(changes.filter(id => id === w.id).length, 1, 'the bell is refreshed once')
    await clear()
  })

  await t.test('one alert for each silence, and an app that rarely sends is not reported again within a month', async () => {
    const w = await workspace(), daily = await w.app('shop', { contact: -40 }), rare = await w.app('blog', { contact: -170, days: 1 })
    await watch(); await Promise.all([watch(), watch(), watch()])
    assert.equal((await w.alerts()).length, 2)
    await admin.query("UPDATE finding_alerts SET created_at=now()-interval '20 days', last_seen_at=now()-interval '20 days', first_seen_at=now()-interval '27 days', email_state='sent'")
    await watch()
    assert.deepEqual((await w.alerts()).map(item => item.split(' ')[0]), ['blog', 'shop', 'shop'], 'a later silence of a daily app is news, that of a rare one is not')
    await admin.query('DELETE FROM finding_alerts')
    await admin.query('UPDATE collector_credentials SET window_start=now() WHERE id=ANY($1)', [[daily, rare]]); await watch()
    assert.deepEqual(await w.alerts(), [], 'an app that is back is not quiet')
    await clear()
  })

  await t.test('a job that runs every second day is not taken for a daily one', async () => {
    const w = await workspace(), last = Date.now() - 40 * 3_600_000, minute = Math.floor(last / 60_000) * 60_000
    const key = await w.app('backup', { contact: -40, days: 0 })
    await admin.query('UPDATE collector_credentials SET window_start=$2 WHERE id=$1', [key, new Date(minute)])
    // Three seconds after the full minute, as a scheduled job does. Contact is kept to the minute.
    await admin.query(`INSERT INTO events(id,workspace_id,event_id,timestamp,event,source,host,severity,attributes,quota_bytes)
      SELECT gen_random_uuid(),$1,'job-'||n,$2::timestamptz-n*interval '2 days','Synthetic','backup','host','low','{}',100 FROM generate_series(0,4) n`, [w.id, new Date(minute + 3000)])
    await watch()
    assert.deepEqual(await w.alerts(), [])
    await clear()
  })

  await t.test('a long weekend does not hide a real outage later that month', async () => {
    const w = await workspace(); await w.app('office', { contact: -80, days: 5 }); await watch()
    await admin.query("UPDATE finding_alerts SET created_at=now()-interval '10 days', last_seen_at=now()-interval '10 days', first_seen_at=now()-interval '13 days', email_state='sent'")
    await watch()
    assert.equal((await w.alerts()).length, 2)
    await clear()
  })

  await t.test('apps that stop together do not use up the emails for a real finding', async () => {
    const w = await workspace()
    for (let index = 0; index < 12; index++) await w.app(`app-${index}`, { contact: -40 })
    await watch()
    const claimed = async () => (await store.claimFindingEmails(20)).filter(item => item.workspaceId === w.id).map(item => item.ruleId)
    assert.deepEqual(await claimed(), Array(5).fill('VC-APP-QUIET'), 'five a day, the others are under the bell')
    await admin.query(`INSERT INTO finding_alerts(id,workspace_id,rule_id,name,severity,source,first_seen_at,finding_count) SELECT gen_random_uuid(),$1,'VC-T'||n,'Synthetic','high','app-'||n%2,now(),1 FROM generate_series(1,11) n`, [w.id])
    assert.equal((await claimed()).length, 10, 'findings keep their own ten')
    await clear()
  })

  await t.test('an email that was never sent is tried again without marking the alert as new', async () => {
    const w = await workspace(); await w.app('shop', { contact: -40 }); await watch()
    await admin.query("UPDATE finding_alerts SET last_seen_at=date_trunc('milliseconds',now()-interval '2 hours'), created_at=now()-interval '2 hours'")
    const seen = async () => (await admin.query('SELECT last_seen_at FROM finding_alerts WHERE workspace_id=$1', [w.id])).rows[0].last_seen_at.toISOString()
    const before = await seen()
    assert.equal((await store.claimFindingEmails(20)).length, 0, 'the server was stopped for too long')
    await watch()
    assert.equal(await seen(), before)
    assert.equal((await store.claimFindingEmails(20)).length, 1)
    await watch()
    assert.equal((await store.claimFindingEmails(20)).length, 0, 'not while it is being sent')
    await clear()
  })

  await t.test('a new key that never reached the app is noticed', async () => {
    const w = await workspace()
    await w.app('shop', { contact: -40, revoked: true }); await w.app('shop', { contact: null, made: -37 })
    await w.app('just-replaced', { contact: -72, ends: -7.5 * 24 }); await w.app('just-replaced', { contact: null, made: -1 })
    await watch()
    assert.deepEqual(await w.alerts(), ['shop VC-APP-QUIET high pending'])
    await clear()
  })

  await t.test('a key is announced a week ahead and when it has ended, unless a newer one took over', async () => {
    const w = await workspace()
    await w.app('soon', { ends: 6 * 24 }); await w.app('later', { ends: 8 * 24 })
    await w.app('ended', { contact: -3, ends: -2 }); await w.app('long-ended', { contact: -9 * 24, ends: -8 * 24 })
    await w.app('replacement-unused', { contact: -3, ends: -2 }); await w.app('replacement-unused', { contact: null, made: -24 })
    await w.app('replaced', { ends: 2 * 24 }); await w.app('replaced', { contact: null, ends: 80 * 24 })
    await w.app('one-day', { ends: 12, made: -12 }); await w.app('unused', { contact: null, ends: 24 }); await w.app('cancelled', { ends: 24, revoked: true })
    await watch(); await watch()
    assert.deepEqual(await w.alerts(), ['ended VC-KEY-ENDED high pending', 'replacement-unused VC-KEY-ENDED high pending', 'soon VC-KEY-ENDING medium pending'])
    await clear()
  })

  await t.test('the setting is respected, and an email that was held back is tried again while it lasts', async () => {
    const w = await workspace(); await w.app('daily', { contact: -40 }); await w.app('rare', { contact: -170, days: 1 })
    const states = async () => (await w.alerts()).map(item => item.split(' ')[3])
    const heldBack = (minutes: number) => admin.query("UPDATE finding_alerts SET email_state='skipped', email_attempts=1, last_seen_at=now()-make_interval(mins=>$1)", [minutes])
    await admin.query("UPDATE workspaces SET finding_email_level='high' WHERE id=$1", [w.id])
    await watch()
    assert.deepEqual(await states(), ['pending', 'skipped'])
    await heldBack(30); await watch()
    assert.deepEqual(await states(), ['skipped', 'skipped'], 'not more than once an hour')
    await heldBack(61); await watch()
    assert.deepEqual(await states(), ['pending', 'skipped'])
    const [email, ...more] = (await store.claimFindingEmails(20)).filter(item => item.workspaceId === w.id)
    assert.equal(more.length, 0)
    const message = findingMessage(email)
    assert.equal(message.subject, 'daily went quiet')
    assert.doesNotMatch(JSON.stringify([email, message]), /secret/)
    await clear()
  })

  await t.test('the application login learns only which workspaces to refresh', async () => {
    const w = await workspace(); await w.app('daily', { contact: -40 })
    assert.deepEqual((await appRole.query('SELECT * FROM public.raise_connection_alerts()')).rows, [{ workspace_key: w.id }])
    assert.equal((await appRole.query('SELECT 1 FROM finding_alerts')).rowCount, 0)
    await clear()
  })
})
