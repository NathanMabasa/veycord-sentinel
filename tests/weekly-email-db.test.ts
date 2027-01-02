import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Pool } from 'pg'
import { PostgresStore } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

const HOUR = 3_600_000, DAY = 24 * HOUR
/** Monday 4 January 2027, 07:00 in South Africa. */
const MONDAY = Date.parse('2027-01-04T05:00:00Z')
const date = (value: number) => new Date(value)

test('administrators get one summary a week, on Monday morning, about their own workspace', async t => {
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId: fixture.workspaceId, allowLocalInsecure: true, identityEnabled: true })
  const plain = new URL(env.DATABASE_URL); plain.search = ''
  const appRole = new Pool({ connectionString: plain.toString(), ssl: false, max: 1 })
  t.after(async () => { await Promise.all([store.close(), appRole.end()]); await fixture.close() })
  /** Lets the application ask as if it were another moment. */
  const clock = (now: number) => admin.query(`CREATE OR REPLACE FUNCTION public.claim_weekly_email() RETURNS TABLE(workspace_key uuid, week date) LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,public,pg_temp AS $$ SELECT * FROM public.claim_weekly_email_at('${date(now).toISOString()}') $$`)
  const claim = async (now: number) => { await clock(now); return store.claimWeeklyEmail() }
  const clear = () => admin.query('UPDATE workspaces SET weekly_email=false')
  await clear() // The fixture has a workspace of its own.

  async function workspace({ contact = MONDAY - HOUR, made = MONDAY - 20 * DAY } = {}) {
    const id = randomUUID()
    await admin.query("INSERT INTO workspaces(id,name) VALUES ($1,'Synthetic')", [id])
    const app = (source: string, at: number, { ends = MONDAY + 60 * DAY, revoked = false } = {}) => admin.query(
      'INSERT INTO collector_credentials(id,workspace_id,source,token_hash,created_at,expires_at,revoked_at,window_start) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), id, source, randomBytes(32).toString('hex'), date(made), date(ends), revoked ? date(MONDAY) : null, date(at)])
    await app('shop', contact)
    return { id, app }
  }

  await t.test('from Monday 07:00 in South Africa for one day, and once a week', async () => {
    const { id } = await workspace()
    for (const wrong of [MONDAY - 1, MONDAY - DAY, MONDAY + DAY, MONDAY + 3 * DAY]) assert.equal(await claim(wrong), null, date(wrong).toISOString())
    const first = await claim(MONDAY)
    assert.deepEqual([first?.workspaceId, first?.week], [id, '2027-01-04'])
    await store.finishWeeklyEmail(id, 2)
    for (const later of [MONDAY + 1000, MONDAY + 23 * HOUR]) assert.equal(await claim(later), null)
    assert.equal((await claim(MONDAY + 7 * DAY + 23 * HOUR))?.week, '2027-01-11')
    await clear()
  })

  await t.test('one that fails is tried three times, and two servers never send the same one', async () => {
    const { id } = await workspace(); await clock(MONDAY)
    assert.equal((await Promise.all([1, 2, 3].map(() => store.claimWeeklyEmail()))).filter(Boolean).length, 1)
    const waited = () => admin.query('UPDATE workspaces SET weekly_email_next=$2 WHERE id=$1 AND weekly_email_next IS NOT NULL', [id, date(MONDAY - 1)])
    for (const attempt of [2, 3]) {
      assert.equal(await store.claimWeeklyEmail(), null, 'not while it is being sent')
      await store.finishWeeklyEmail(id, 0); await waited()
      assert.ok(await store.claimWeeklyEmail(), `attempt ${attempt}`)
    }
    await store.finishWeeklyEmail(id, 0); await waited()
    assert.equal(await store.claimWeeklyEmail(), null)
    await clear()
  })

  await t.test('a workspace whose figures cannot be counted does not hold up the others', async () => {
    const first = await workspace(), second = await workspace(); await clock(MONDAY)
    const [broken, working] = [first.id, second.id].sort()
    await admin.query('ALTER FUNCTION public.weekly_email_summary(uuid,date) RENAME TO weekly_email_summary_real')
    await admin.query(`CREATE FUNCTION public.weekly_email_summary(p uuid, w date) RETURNS TABLE(kept bigint, high integer, medium integer, low integer, unresolved integer, most jsonb, stopped jsonb, fullness float8, refused boolean)
      LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN IF p = '${broken}' THEN RAISE EXCEPTION 'too slow'; END IF; RETURN QUERY SELECT * FROM public.weekly_email_summary_real(p, w); END $$`)
    await assert.rejects(store.claimWeeklyEmail())
    assert.equal((await store.claimWeeklyEmail())?.workspaceId, working)
    await admin.query('DROP FUNCTION public.weekly_email_summary(uuid,date)')
    await admin.query('ALTER FUNCTION public.weekly_email_summary_real(uuid,date) RENAME TO weekly_email_summary')
    await clear()
  })

  await t.test('only a workspace with an app that was in use gets one', async () => {
    await admin.query("INSERT INTO workspaces(id,name) VALUES (gen_random_uuid(),'Empty')")
    await workspace({ contact: MONDAY - 31 * DAY, made: MONDAY - 40 * DAY }); await workspace({ made: MONDAY + HOUR, contact: MONDAY + 2 * HOUR })
    assert.equal(await claim(MONDAY + 3 * HOUR), null)
    await clear()
  })

  await t.test('it counts the findings of the seven days before, and repeats nothing from an event', async () => {
    const { id } = await workspace()
    const finding = async (at: number, severity: string, name = 'Failed sign-ins', source = 'shop', status = 'new') => {
      const event = randomUUID()
      await admin.query("INSERT INTO events(id,workspace_id,event_id,timestamp,received_at,event,source,host,severity,attributes,quota_bytes) VALUES ($1::uuid,$2,$1::text,$3,$3,'secret-event',$4,'secret-host','low','{}',100)", [event, id, date(at), source])
      await admin.query("INSERT INTO findings(id,workspace_id,event_uuid,rule_id,name,severity,technique_id,reason,status,created_at) VALUES (gen_random_uuid(),$1,$2,'VC-T1',$3,$4,'T1110','secret-reason',$5,$6)", [id, event, name, severity, status, date(at)])
    }
    for (const days of [1, 2, 3]) await finding(MONDAY - days * DAY, 'medium')
    await finding(MONDAY - 1000, 'high', 'Guessed password'); await finding(MONDAY - 7 * DAY + 1000, 'low', 'Small', 'blog', 'resolved')
    await finding(MONDAY - 7 * DAY - 1000, 'high'); await finding(MONDAY + 1000, 'high')
    const summary = (await claim(MONDAY + HOUR))!
    assert.deepEqual([summary.events, summary.high, summary.medium, summary.low, summary.open, summary.stopped], [5, 1, 3, 1, 4, []])
    assert.equal(summary.refused, false)
    assert.deepEqual(summary.most, [{ name: 'Failed sign-ins', source: 'shop', count: 3 }, { name: 'Guessed password', source: 'shop', count: 1 }, { name: 'Small', source: 'blog', count: 1 }])
    assert.ok(summary.fullness > 0 && summary.fullness < 0.001)
    assert.doesNotMatch(JSON.stringify(summary), /secret/)
    await clear()
  })

  await t.test('it says when events were refused that week, not before it', async () => {
    for (const [at, expected] of [[MONDAY - 8 * DAY, false], [MONDAY - DAY, true]] as const) {
      const { id } = await workspace()
      await admin.query('UPDATE workspaces SET storage_refused_at=$2 WHERE id=$1', [id, date(at)])
      assert.equal((await claim(MONDAY))?.refused, expected)
      await clear()
    }
  })

  await t.test('it names the apps that are still silent, not those that came back or were cancelled', async () => {
    const { id, app } = await workspace(), quiet = MONDAY - 3 * DAY
    const alert = (rule: string, source: string, moment: number) => admin.query("INSERT INTO finding_alerts(id,workspace_id,rule_id,name,severity,source,first_seen_at,finding_count,email_state) VALUES (gen_random_uuid(),$1,$2,'Synthetic','high',$3,$4,1,'sent')", [id, rule, source, date(moment)])
    await app('blog', quiet); await alert('VC-APP-QUIET', 'blog', quiet)
    await app('back', MONDAY - HOUR); await alert('VC-APP-QUIET', 'back', quiet)
    await app('cancelled', quiet, { revoked: true }); await alert('VC-APP-QUIET', 'cancelled', quiet)
    await app('ended', quiet, { ends: MONDAY - 2 * DAY }); await alert('VC-KEY-ENDED', 'ended', MONDAY - 2 * DAY)
    await app('ending', MONDAY - HOUR, { ends: MONDAY + DAY }); await alert('VC-KEY-ENDING', 'ending', MONDAY + DAY)
    assert.deepEqual((await claim(MONDAY))?.stopped, ['blog', 'ended'])
    await clear()
  })

  await t.test('only an administrator can switch it off, for their own workspace, and it is recorded', async () => {
    const mine = await workspace(), other = await workspace()
    for (const [user, place, role] of [['owner', mine.id, 'admin'], ['viewer', mine.id, 'viewer'], ['analyst', mine.id, 'analyst'], ['stranger', other.id, 'admin']]) {
      await admin.query('INSERT INTO sentinel_identity."user"(id,name,email,"emailVerified") VALUES ($1,$1,$2,true)', [user, `${user}@example.test`])
      await admin.query('INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES ($1,$2,$3)', [user, place, role])
    }
    const set = (user: string, on: boolean) => store.runInWorkspace(mine.id, () => store.runAsActor(user, () => store.setWeeklyEmail(on)))
    for (const user of ['viewer', 'analyst', 'stranger']) assert.equal(await set(user, false), 'refused', user)
    assert.equal(await store.runInWorkspace(mine.id, () => store.setWeeklyEmail(false)), 'refused', 'nobody is signed in')
    assert.deepEqual((await Promise.all([set('owner', false), set('owner', false)])).sort(), ['changed', 'same'])
    assert.equal((await store.runInWorkspace(mine.id, () => store.findingAlerts())).weekly, false)
    const log = await admin.query("SELECT details FROM audit_entries WHERE workspace_id=$1 AND action='limits.updated'", [mine.id])
    assert.deepEqual(log.rows.map(row => row.details), [{ weeklyEmail: false, actorId: 'owner' }], 'once, because the second time changed nothing')
    assert.deepEqual([(await claim(MONDAY))?.workspaceId, await claim(MONDAY)], [other.id, null])
    for (let times = 0; times < 4; times++) assert.deepEqual([await set('owner', true), await set('owner', false)], ['changed', 'changed'])
    assert.deepEqual([await set('owner', true), await set('owner', false)], ['changed', 'refused'], 'five times a day, because each one emails the other administrators')
    await admin.query("DELETE FROM audit_entries WHERE workspace_id=$1 AND details->>'weeklyEmail'='true'", [mine.id])
    await admin.query("UPDATE audit_entries SET occurred_at=now()-interval '2 days' WHERE workspace_id=$1", [mine.id])
    assert.equal(await set('owner', false), 'changed', 'again the next day')
    await admin.query('UPDATE workspaces SET max_audit_entries=1 WHERE id=$1', [mine.id])
    assert.deepEqual([await set('owner', true), await set('owner', false)], ['changed', 'refused'], 'never off without a record')
    await clear()
  })

  await t.test('the application login cannot choose the moment or write the setting itself', async () => {
    await assert.rejects(appRole.query('SELECT * FROM public.claim_weekly_email_at(now())'), /permission denied/)
    const { id } = await workspace()
    assert.equal((await appRole.query("SELECT * FROM public.weekly_email_summary($1,'2027-01-04')", [id])).rowCount, 0, 'figures only for a summary that is being sent')
    await assert.rejects(appRole.query('UPDATE workspaces SET weekly_email=false'), /permission denied/)
  })
})
