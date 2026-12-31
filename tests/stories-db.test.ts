import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { EventInput } from '../server/data-model.js'
import { PostgresStore, StoreInputError } from '../server/storage/postgres-store.js'
import { identityFixture } from './helpers/identity-fixture.js'

const ACTIONS: Record<string, [category: string, action: string, outcome: string]> = {
  fail: ['authentication', 'login_failed', 'failure'],
  in: ['authentication', 'login_succeeded', 'success'],
  administrator_added: ['account', 'administrator_added', 'success'],
}

test('stories link what one account or visitor did, and never strangers', async t => {
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const stores: PostgresStore[] = []
  t.after(async () => { await Promise.all(stores.map(store => store.close())); await fixture.close() })
  const [ALICE, BOB, CAROL, DAVE, ERIN, THIEF, HOME] = ['a1', 'b2', 'c3', '12', '34', 'd4', 'e5'].map(part => part.repeat(16))

  /** Each case has a workspace of its own. Times are minutes from five hours ago. */
  const place = async () => {
    const workspaceId = randomUUID()
    await admin.query('INSERT INTO workspaces(id,name) VALUES ($1,$2)', [workspaceId, 'Synthetic stories'])
    const store = new PostgresStore({ connectionString: env.DATABASE_URL, workspaceId, allowLocalInsecure: true, identityEnabled: true })
    stores.push(store)
    const start = Date.now() - 5 * 3_600_000
    const event = (minute: number, what: string, person: string | null, visitor: string | null, more: Partial<EventInput> = {}): EventInput => {
      const [category, action, outcome] = ACTIONS[what] ?? ['site_change', what, 'success']
      return {
        eventId: randomUUID(), timestamp: new Date(start + minute * 60_000).toISOString(), event: `Synthetic ${what}`, source: 'shop', host: 'shop', severity: 'low', outcome,
        attributes: { category, action, ...(person ? { personCode: person } : {}), ...(visitor ? { visitorCode: visitor } : {}) }, ...more,
      }
    }
    const send = (...events: EventInput[]) => store.ingest(events, events.map(() => []))
    const fails = (minute: number, person: string | null, visitor: string | null, count = 5, more: Partial<EventInput> = {}) =>
      Array.from({ length: count }, (_, index) => event(minute + index / 100, 'fail', person, visitor, more))
    const stories = async () => (await store.listFindings(100)).filter(item => ['VC-009', 'VC-010'].includes(item.ruleId))
    return { workspaceId, store, event, send, fails, stories }
  }

  await t.test('a break-in is told from the first guess to the last change', async () => {
    const { store, event, send, fails, stories } = await place()
    await send(...fails(0, ALICE, THIEF, 6))
    assert.deepEqual(await stories(), [], 'guessing alone is not a story')
    const signIn = event(1, 'in', ALICE, THIEF)
    await send(signIn)
    const [first] = await stories()
    assert.deepEqual([first.ruleId, first.severity, first.eventId, first.evidence], ['VC-009', 'medium', signIn.eventId,
      ['App: shop', 'Failed sign-ins in the hour before: at least 6', 'Linked by: the same account and the same visitor']])
    await send(event(2, 'theme_changed', ALICE, THIEF))
    assert.equal((await stories()).length, 1, 'an ordinary change is not a finding')
    await send(event(3, 'administrator_added', ALICE, THIEF), event(4, 'extension_installed', ALICE, THIEF), event(5, 'monitoring_deactivated', ALICE, THIEF))
    const changes = (await stories()).filter(item => item.ruleId === 'VC-010')
    assert.equal(changes.length, 1, 'more changes belong to the same story')
    assert.deepEqual([changes[0].severity, changes[0].evidence[1], changes[0].evidence[3]], ['high', 'What changed: an account was given administrator access', 'Linked by: the same account and the same visitor'])
    await send(event(4.5, 'plugin_activated', BOB, HOME))
    const told = (await store.findingStory(changes[0].id))!
    assert.deepEqual(told.steps.map(step => [step.what, step.count, step.trigger]), [
      ['Synthetic fail', 6, false], ['Synthetic in', 1, false], ['Synthetic theme_changed', 1, false],
      ['Synthetic administrator_added', 1, true], ['Synthetic extension_installed', 1, false], ['Synthetic monitoring_deactivated', 1, false]])
    assert.equal(told.more, false)
    assert.doesNotMatch(JSON.stringify([told, await stories()]), new RegExp([ALICE, THIEF, BOB, HOME].join('|')))
    assert.deepEqual((await store.findingAlerts()).alerts.map(item => `${item.ruleId} ${item.severity} ${item.count}`).sort(), ['VC-008 medium 1', 'VC-009 medium 1', 'VC-010 high 1'])

    await store.updateFindingStatus(first.id, 'resolved')
    await send(event(6, 'in', ALICE, THIEF))
    assert.equal((await stories()).length, 2, 'a resolved story does not come straight back')
    await send(...fails(10, ALICE, THIEF), event(11, 'in', ALICE, THIEF))
    assert.equal((await stories()).length, 3, 'but a new attack does')
  })

  await t.test('time alone never links people', async () => {
    const { event, send, fails, stories } = await place()
    await send(...fails(0, ALICE, THIEF, 20), event(1, 'in', BOB, HOME), event(2, 'administrator_added', BOB, HOME))
    assert.deepEqual(await stories(), [])
    await send(...fails(3, null, null, 20), event(4, 'in', null, null), event(5, 'administrator_added', null, null))
    assert.deepEqual(await stories(), [], 'an app that sends no codes gets no stories')
    await send(event(70, 'in', ALICE, THIEF))
    assert.deepEqual(await stories(), [], 'failures from more than an hour before do not count')
    await send(...fails(100, ALICE, THIEF, 4), event(101, 'in', ALICE, THIEF))
    assert.deepEqual(await stories(), [], 'four are not enough')
  })

  await t.test('guessing many accounts, or from many places, is seen as well', async () => {
    const many = await place()
    await many.send(...[ALICE, BOB, CAROL, null, null].map((person, index) => many.event(index / 10, 'fail', person, THIEF)), many.event(1, 'in', BOB, THIEF))
    assert.deepEqual((await many.stories()).map(item => item.evidence[2]), ['Linked by: the same account and the same visitor'])
    await many.send(many.event(2, 'in', CAROL, THIEF))
    assert.equal((await many.stories()).length, 2, 'an open story does not hide a second account')

    const spread = await place()
    await spread.send(...Array.from({ length: 5 }, (_, index) => spread.event(index / 10, 'fail', ALICE, `${index}f`.repeat(16))), spread.event(1, 'in', ALICE, THIEF))
    assert.deepEqual((await spread.stories()).map(item => item.evidence[2]), ['Linked by: the same account'])

    const between = await place()
    await between.send(...between.fails(0, ALICE, THIEF, 3), between.event(0.5, 'in', CAROL, THIEF), ...between.fails(0.6, ALICE, THIEF, 2), between.event(1, 'in', ALICE, THIEF))
    assert.equal((await between.stories()).length, 1, 'signing in to an own account in between does not start the count again')
  })

  await t.test('an alert about the owner does not hide somebody else', async () => {
    const { event, send, fails, stories } = await place()
    const count = async () => (await stories()).map(item => item.ruleId).sort().join()
    await send(...fails(0, ALICE, HOME), event(1, 'in', ALICE, HOME), event(2, 'extension_installed', ALICE, HOME))
    assert.equal(await count(), 'VC-009,VC-010')
    await send(event(3, 'plugin_deleted', ALICE, HOME))
    assert.equal(await count(), 'VC-009,VC-010', 'the same person going on is one story')
    await send(event(4, 'extension_installed', ALICE, THIEF))
    assert.equal(await count(), 'VC-009,VC-010,VC-010', 'the same change from somewhere else')
    await send(event(5, 'administrator_added', ALICE, THIEF), event(5.1, 'monitoring_deactivated', ALICE, THIEF))
    assert.equal(await count(), 'VC-009,VC-010,VC-010,VC-010', 'a worse change')
    await send(...fails(6, ALICE, THIEF), event(7, 'in', ALICE, THIEF))
    assert.equal(await count(), 'VC-009,VC-009,VC-010,VC-010,VC-010', 'a new break-in into the same account')
  })

  await t.test('the owner signing in does not reset the count for a thief', async () => {
    const { event, send, fails, stories } = await place()
    await send(...fails(0, ALICE, THIEF, 20), event(1, 'in', ALICE, HOME))
    assert.equal((await stories()).length, 1)
    await send(event(2, 'fail', ALICE, THIEF), event(3, 'in', ALICE, THIEF))
    assert.equal((await stories()).length, 2)
  })

  await t.test('without a visitor, an open finding covers little', async () => {
    const { event, send, fails, stories } = await place()
    const count = async () => (await stories()).map(item => item.ruleId).sort().join()
    await send(...fails(0, ALICE, null), event(1, 'in', ALICE, null), event(2, 'administrator_added', ALICE, null), event(3, 'administrator_added', ALICE, null))
    assert.equal(await count(), 'VC-009,VC-010')
    await send(event(30, 'in', ALICE, null))
    assert.equal(await count(), 'VC-009,VC-010', 'signing in again is not news')
    await send(...fails(70, ALICE, null), event(71, 'in', ALICE, null), event(72, 'administrator_added', ALICE, null))
    assert.equal(await count(), 'VC-009,VC-009,VC-010,VC-010', 'it can be someone else')
  })

  await t.test('linking has one time limit for a whole delivery', async st => {
    const { store, event, send, fails, stories } = await place()
    const logged = st.mock.method(console, 'error', () => {})
    await admin.query("CREATE FUNCTION synthetic_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.7); RETURN NEW; END $$")
    await admin.query("CREATE TRIGGER synthetic_wait BEFORE INSERT ON findings FOR EACH ROW WHEN (NEW.rule_id IN ('VC-009','VC-010')) EXECUTE FUNCTION synthetic_wait()")
    const started = Date.now()
    try {
      await send(...[ALICE, BOB, CAROL, DAVE].flatMap((person, index) => [...fails(index, person, null), event(index + 0.5, 'in', person, null)]))
    } finally { await admin.query('DROP TRIGGER synthetic_wait ON findings'); await admin.query('DROP FUNCTION synthetic_wait()') }
    assert.ok(Date.now() - started < 2300, `${Date.now() - started} ms`)
    assert.equal((await store.summary()).eventCount, 24)
    assert.deepEqual([await stories(), logged.mock.callCount()], [[], 1])
  })

  await t.test('sign-ins without an account cannot pose as an office', async () => {
    const { event, send, fails, stories } = await place()
    await send(...[0, 1, 2, 3, 4].map(minute => event(minute, 'in', null, THIEF)))
    await send(...fails(5, null, THIEF), event(6, 'in', null, THIEF))
    assert.equal((await stories()).length, 1)
  })

  await t.test('other traffic does not hide an attack, and late deliveries hold several', async () => {
    const busy = await place()
    await busy.send(...busy.fails(0, null, THIEF))
    for (let part = 0; part < 3; part++) await busy.send(...Array.from({ length: 200 }, (_, index) => busy.event(1 + part + index / 1000, 'theme_changed', null, THIEF)))
    await busy.send(busy.event(6, 'in', ALICE, THIEF))
    assert.equal((await busy.stories()).length, 1)

    const late = await place()
    const day = 24 * 60
    await late.send(...late.fails(-2 * day, ALICE, THIEF), late.event(1 - 2 * day, 'in', ALICE, THIEF), ...late.fails(0, ALICE, THIEF), late.event(1, 'in', ALICE, THIEF), late.event(2, 'administrator_added', ALICE, THIEF))
    assert.deepEqual((await late.stories()).map(item => item.ruleId).sort(), ['VC-009', 'VC-009', 'VC-010'])
  })

  await t.test('many earlier findings do not make a delivery slow', async st => {
    const { workspaceId, event, fails, send, stories } = await place()
    const logged = st.mock.method(console, 'error', () => {})
    await send(event(0, 'fail', ALICE, THIEF))
    await admin.query(`WITH old AS (INSERT INTO events (id,workspace_id,event_id,timestamp,event,source,host,severity,outcome,attributes,person_key,visitor_key,quota_bytes)
      SELECT gen_random_uuid(),workspace_id,event_id||n,timestamp + n * interval '1 millisecond',event,source,host,severity,outcome,attributes,person_key,visitor_key,quota_bytes FROM events, generate_series(1,5000) n WHERE workspace_id=$1 RETURNING id)
      INSERT INTO findings (id,workspace_id,event_uuid,rule_id,name,severity,technique_id,reason,evidence,rule_version,status,created_at)
      SELECT gen_random_uuid(),$1,id,rule,'Synthetic','medium','T1110','Synthetic','[]'::jsonb,'1.0.0','resolved',now()-interval '1 day' FROM old, unnest(ARRAY['VC-009','VC-010']) rule`, [workspaceId])
    // The database does this by itself, but not in the moment after so many rows arrive at once.
    await admin.query('ANALYZE events, findings')
    await send(...fails(1, ALICE, THIEF))
    const started = Date.now()
    await send(...Array.from({ length: 100 }, (_, index) => event(2 + index / 100, 'in', ALICE, THIEF)), ...Array.from({ length: 100 }, (_, index) => event(4 + index / 100, 'administrator_added', ALICE, THIEF)))
    st.diagnostic(`with 10,000 earlier findings: ${Date.now() - started} ms`)
    assert.equal(logged.mock.callCount(), 0, 'linking was skipped')
    assert.deepEqual((await stories()).filter(item => item.status === 'new').map(item => item.ruleId).sort(), ['VC-009', 'VC-010'])
  })

  await t.test('events are stored even when linking fails', async st => {
    const { store, event, send, fails, stories } = await place()
    const logged = st.mock.method(console, 'error', () => {})
    await admin.query("ALTER TABLE findings ADD CONSTRAINT synthetic_refusal CHECK (rule_id <> 'VC-009') NOT VALID")
    try { await send(...fails(0, ALICE, THIEF), event(1, 'in', ALICE, THIEF)) } finally { await admin.query('ALTER TABLE findings DROP CONSTRAINT synthetic_refusal') }
    assert.equal((await store.summary()).eventCount, 6)
    assert.deepEqual((await store.listFindings(10)).map(item => item.ruleId), ['VC-008'], 'other findings stay')
    assert.deepEqual(await stories(), [])
    assert.deepEqual(logged.mock.calls.map(call => call.arguments[0]), ['{"level":"error","event":"stories.skipped","code":"23514"}'])
  })

  await t.test('an office or a proxy is not one visitor', async () => {
    const { event, send, fails, stories } = await place()
    await send(...[ALICE, BOB, CAROL, DAVE].map((person, index) => event(index, 'in', person, HOME)))
    await send(...fails(5, null, HOME, 8), event(6, 'in', ERIN, HOME), event(7, 'administrator_added', ERIN, HOME))
    assert.deepEqual(await stories(), [])
    await send(...fails(8, ALICE, HOME), event(9, 'in', ALICE, HOME))
    assert.deepEqual((await stories()).map(item => item.evidence[2]), ['Linked by: the same account'], 'the account still counts')
  })

  await t.test('an address links apps, an account name does not', async () => {
    const { store, event, send, stories } = await place()
    const from = (minute: number, what: string, source: string, user: string, srcIp: string) => event(minute, what, null, null, { source, user, srcIp })
    await send(...Array.from({ length: 5 }, (_, index) => from(index / 10, 'fail', 'shop', 'admin', '203.0.113.9')), from(1, 'in', 'blog', 'admin', '198.51.100.7'))
    assert.deepEqual(await stories(), [], 'one name in two apps can be two people')
    await send(from(2, 'in', 'blog', 'editor', '203.0.113.9'), from(3, 'extension_installed', 'blog', 'editor', '203.0.113.9'))
    const found = await stories()
    assert.deepEqual(found.map(item => [item.ruleId, item.source]).sort(), [['VC-009', 'blog'], ['VC-010', 'blog']])
    const told = (await store.findingStory(found.find(item => item.ruleId === 'VC-010')!.id))!
    assert.deepEqual(told.steps.map(step => `${step.source} ${step.what} ${step.count} ${step.by}`), ['shop Synthetic fail 5 visitor', 'blog Synthetic in 1 both', 'blog Synthetic extension_installed 1 both'])
    assert.doesNotMatch(JSON.stringify([told, found]), /203\.0\.113|198\.51|editor/)
  })

  await t.test('another workspace can neither be linked nor read', async () => {
    const mine = await place(), other = await place()
    const same = { user: 'admin', srcIp: '203.0.113.9' }
    await mine.send(...mine.fails(0, null, null, 5, same))
    await other.send(other.event(1, 'in', null, null, same))
    assert.deepEqual(await other.stories(), [])
    await mine.send(mine.event(1, 'in', null, null, same))
    const [story] = await mine.stories()
    assert.equal(await other.store.findingStory(story.id), null)
    await assert.rejects(mine.store.findingStory('nonsense'), StoreInputError)
  })

  await t.test('a flood cannot make a delivery slow', async () => {
    const { store, workspaceId, event, send, stories } = await place()
    await send(event(0, 'fail', ALICE, THIEF))
    await admin.query(`INSERT INTO events (id,workspace_id,event_id,timestamp,event,source,host,severity,outcome,attributes,person_key,visitor_key,quota_bytes)
      SELECT gen_random_uuid(),workspace_id,event_id||n,timestamp + n * interval '10 milliseconds',event,source,host,severity,outcome,attributes,person_key,visitor_key,quota_bytes
        FROM events, generate_series(1,40000) n WHERE workspace_id=$1`, [workspaceId])
    const batch = Array.from({ length: 200 }, (_, index) => event(20 + index / 100, 'in', index % 2 ? ALICE : `${100 + index}`.repeat(8), THIEF))
    const started = Date.now()
    await send(...batch)
    const stored = Date.now() - started
    const list = await stories()
    assert.ok(list.length >= 1 && list.length <= 4, `${list.length} stories`)
    const changes = Array.from({ length: 200 }, (_, index) => event(21 + index / 100, index % 2 ? 'extension_installed' : 'administrator_added', index % 3 ? ALICE : `${100 + index}`.repeat(8), THIEF))
    const changing = Date.now()
    await send(...changes)
    t.diagnostic(`200 changes in ${Date.now() - changing} ms`)
    assert.ok(Date.now() - changing < 3000)
    const asked = Date.now()
    const told = (await store.findingStory(list[0].id))!
    const read = Date.now() - asked
    t.diagnostic(`200 sign-ins against 40,000 failures: stored in ${stored} ms, story read in ${read} ms`)
    assert.ok(told.more && told.steps.length > 0)
    assert.ok(stored < 3000 && read < 1000)
  })
})
