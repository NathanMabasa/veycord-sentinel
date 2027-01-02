import { randomUUID } from 'node:crypto'
import type { PoolClient, QueryResult, QueryResultRow } from 'pg'
import type { FindingStory } from '../data-model.js'
import { STORY_HOURS, SUSPICIOUS_SIGN_IN_MINUTES, siteChangeRule, suspiciousSignInRule } from '../detections.js'
import { TAKEOVER_CHANGES, WORST_CHANGES, storySteps, type LinkedRow } from '../stories.js'

type Rule = typeof suspiciousSignInRule
type Database = { query<T extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<T>> }
/** Each count looks at this many events at most, newest first, so a flood cannot make storing events slow. */
const LOOK_BACK = 500
/** More accounts than this signing in from one visitor in a day is an office or a proxy, not one person. */
const PEOPLE_PER_VISITOR = 3
const MOST_LINKED = 500
/** Half of the time in which changes count, so a change after a covered sign-in still falls within that time. */
const COVER_HOURS = STORY_HOURS / 2
/** When the sender does not say where a change came from, it can be somebody else, so a finding covers only this long. */
const UNKNOWN_COVER_HOURS = 1
/** A sender that was offline can deliver several attacks on one account at once. */
const MOST_ROUNDS = 10
/** Open suspicious sign-ins that a change is compared with, newest first. */
const MOST_OPEN = 200
/** Linking is an extra. When it takes longer than this it is skipped, and the events are stored all the same. */
const TIME_LIMIT_MS = 1500

// The aliases and expressions below are constants, never input.
const signedIn = (alias: string) => `lower(${alias}.attributes->>'category') = 'authentication'
  AND (lower(${alias}.outcome) IN ('success','succeeded','allowed') OR lower(${alias}.attributes->>'action') = 'login_succeeded')`
const failed = (alias: string) => `lower(${alias}.attributes->>'category') = 'authentication'
  AND (lower(${alias}.outcome) IN ('failure','failed','denied') OR lower(${alias}.attributes->>'action') = 'login_failed')
  AND ${alias}.attributes->>'failureCount' IS NULL`
// Only accounts that the sender named, per app. Sign-ins without one could otherwise be used to look like an office.
const isShared = (visitor: string, time: string) => `EXISTS (SELECT 1 FROM (
  SELECT x.source, x.person_key FROM events x WHERE x.workspace_id = $1 AND x.visitor_key = ${visitor} AND x.timestamp <= ${time} AND x.timestamp > ${time} - interval '1 day' AND ${signedIn('x')}
   ORDER BY x.timestamp DESC LIMIT ${LOOK_BACK}) d GROUP BY d.source HAVING count(DISTINCT d.person_key) > ${PEOPLE_PER_VISITOR})`
const failures = (column: 'person_key' | 'visitor_key') => `(SELECT count(*)::int FROM (
  SELECT x.outcome, x.attributes FROM events x WHERE x.workspace_id = $1 AND x.${column} = e.${column} AND lower(x.attributes->>'category') = 'authentication' AND x.timestamp <= e.timestamp
     AND x.timestamp > GREATEST(e.timestamp - make_interval(mins => ${SUSPICIOUS_SIGN_IN_MINUTES}), before.timestamp)
   ORDER BY x.timestamp DESC LIMIT ${LOOK_BACK}) p WHERE ${failed('p')})`

/** Findings of one rule with who they were about. Read once for a whole delivery, because a workspace can have thousands. */
const earlier = (rule: string, condition = 'true') => `earlier AS MATERIALIZED (
  SELECT o.timestamp, o.person_key, o.visitor_key, f.status, lower(o.attributes->>'action') AS action
    FROM findings f JOIN events o ON o.workspace_id = f.workspace_id AND o.id = f.event_uuid
   WHERE f.workspace_id = $1 AND f.rule_id = ${rule} AND ${condition} AND f.created_at > now() - interval '8 days')`

const linkedBy = (person: boolean, visitor: boolean) => `Linked by: ${person && visitor ? 'the same account and the same visitor' : person ? 'the same account' : 'the same visitor'}`

/** Gives each statement what is left of one time limit, so many quick ones cannot add up to a long wait. */
function within(client: PoolClient, limitMs: number): Database {
  const end = Date.now() + limitMs
  return { async query<T extends QueryResultRow>(sql: string, values?: unknown[]) {
    const left = end - Date.now()
    if (left <= 0) throw Object.assign(new Error('Linking took too long'), { code: 'time_limit' })
    await client.query("SELECT set_config('statement_timeout', $1, true)", [String(left)])
    return client.query<T>(sql, values)
  } }
}

async function insert(client: Database, workspaceId: string, event: string, rule: Rule, evidence: string[]) {
  const id = randomUUID()
  await client.query(
    `INSERT INTO findings (id, workspace_id, event_uuid, rule_id, name, severity, technique_id, reason, evidence, rule_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
    [id, workspaceId, event, rule.id, rule.name, rule.severity, rule.techniqueId, rule.rationale, JSON.stringify(evidence), rule.version])
  return id
}

/** Without a visitor, the owner and somebody else look the same, so this many sign-ins an hour are kept. */
const KEPT_FROM_UNKNOWN = 20
/**
 * Whether a sign-in that worked only repeats one of the last hour, by the same account from the same place. The first one
 * after enough failures for a finding never does, however often the account signs in, unless those failures arrive late.
 */
export async function repeatsSignIn(client: Database, workspaceId: string, source: string, timestamp: string, person: string | null, visitor: string | null): Promise<boolean> {
  if (!person) return false
  const newest = (column: 'person_key' | 'visitor_key', value: string) => `(SELECT x.* FROM events x WHERE x.workspace_id = $1 AND x.${column} = ${value} AND lower(x.attributes->>'category') = 'authentication'
    AND x.timestamp <= $3::timestamptz AND x.timestamp > $3::timestamptz - make_interval(mins => ${SUSPICIOUS_SIGN_IN_MINUTES}) ORDER BY x.timestamp DESC LIMIT ${LOOK_BACK}) p`
  const same = `p.source = $2 AND p.visitor_key IS NOT DISTINCT FROM $5 AND ${signedIn('p')}`
  const result = await client.query<{ repeats: boolean }>(
    `SELECT COALESCE((known.failures < w.failed_sign_in_threshold AND place.failures < w.failed_sign_in_threshold) OR known.worked > GREATEST(known.failed, place.failed), false)
         AND known.sign_ins >= CASE WHEN $5::text IS NULL THEN ${KEPT_FROM_UNKNOWN} ELSE 1 END AS repeats
       FROM workspaces w,
         (SELECT max(p.timestamp) FILTER (WHERE ${same}) AS worked, count(*) FILTER (WHERE ${same}) AS sign_ins,
                 max(p.timestamp) FILTER (WHERE ${failed('p')}) AS failed, count(*) FILTER (WHERE ${failed('p')}) AS failures FROM ${newest('person_key', '$4')}) known,
         (SELECT max(p.timestamp) FILTER (WHERE ${failed('p')}) AS failed, count(*) FILTER (WHERE ${failed('p')}) AS failures FROM ${newest('visitor_key', '$5')}) place
      WHERE w.id = $1`, [workspaceId, source, timestamp, person, visitor])
  return result.rows[0]?.repeats === true
}

/**
 * A sign-in that worked after repeated failures by the same account or visitor. An open finding covers the same account
 * and visitor for half a day, but not the same account from somewhere else or from an unknown place: that can be someone other than its owner. Failures from before the last finding do not count again, so resolving one does not bring it back. A
 * successful sign-in does not start the count again: an attacker could sign in to an account of their own in between.
 */
async function suspiciousSignIns(client: Database, workspaceId: string, stored: string[], shared: string[]): Promise<string[]> {
  const found = await client.query<{ id: string; source: string; threshold: number; person_failures: number; visitor_failures: number }>(
    `WITH ${earlier('$3')} SELECT DISTINCT ON (c.who, c.visitor_key) c.* FROM (
       SELECT e.id, e.source, e.timestamp, e.visitor_key, COALESCE(e.person_key, e.visitor_key) AS who, w.failed_sign_in_threshold AS threshold,
              ${failures('person_key')} AS person_failures,
              CASE WHEN e.visitor_key = ANY($4::text[]) THEN 0 ELSE ${failures('visitor_key')} END AS visitor_failures
         FROM events e JOIN workspaces w ON w.id = e.workspace_id
         LEFT JOIN LATERAL (
           SELECT s.* FROM earlier s WHERE s.timestamp <= e.timestamp
              AND s.person_key IS NOT DISTINCT FROM e.person_key AND s.visitor_key IS NOT DISTINCT FROM e.visitor_key
            ORDER BY s.timestamp DESC LIMIT 1) before ON true
        WHERE e.workspace_id = $1 AND e.id = ANY($2::uuid[]) AND (e.person_key IS NOT NULL OR e.visitor_key IS NOT NULL) AND ${signedIn('e')}
          AND NOT COALESCE(before.status <> 'resolved' AND before.visitor_key = e.visitor_key AND before.timestamp > e.timestamp - make_interval(hours => ${COVER_HOURS}), false)
     ) c WHERE GREATEST(c.person_failures, c.visitor_failures) >= c.threshold ORDER BY c.who, c.visitor_key, c.timestamp, c.id`,
    [workspaceId, stored, suspiciousSignInRule.id, shared])
  const ids: string[] = []
  for (const row of found.rows) {
    ids.push(await insert(client, workspaceId, row.id, suspiciousSignInRule, [
      `App: ${row.source}`,
      `Failed sign-ins in the hour before: at least ${Math.max(row.person_failures, row.visitor_failures)}`,
      linkedBy(row.person_failures > 0, row.visitor_failures > 0),
    ]))
  }
  return ids
}

type Change = { id: string; source: string; timestamp: Date; action: string; person_key: string | null; visitor_key: string | null; signed_in: Date; person: boolean; visitor: boolean }

/**
 * A sensitive change by whoever made such a sign-in, within a day, in any app they can be recognised in. An open finding
 * covers later changes by the same account and visitor, unless one of them is worse. The owner's own change must not
 * hide what somebody else does with the account.
 */
async function changesAfter(client: Database, workspaceId: string, stored: string[], shared: string[]): Promise<string[]> {
  const found = await client.query<Change>(
    `WITH ${earlier('$5', "f.status <> 'resolved'")} SELECT * FROM (
       SELECT DISTINCT ON (c.id) c.* FROM (
         SELECT e.id, e.source, e.timestamp, lower(e.attributes->>'action') AS action, e.person_key, e.visitor_key, s.timestamp AS signed_in,
                COALESCE(s.person_key = e.person_key, false) AS person, COALESCE(s.visitor_key = e.visitor_key AND s.visitor_key <> ALL($6::text[]), false) AS visitor
           FROM (SELECT f.event_uuid FROM findings f WHERE f.workspace_id = $1 AND f.rule_id = $3 AND f.status <> 'resolved' AND f.created_at > now() - interval '8 days'
                  ORDER BY f.created_at DESC LIMIT ${MOST_OPEN}) f
           JOIN events s ON s.workspace_id = $1 AND s.id = f.event_uuid
           JOIN events e ON e.workspace_id = $1 AND e.id = ANY($2::uuid[]) AND (e.person_key = s.person_key OR e.visitor_key = s.visitor_key)
            AND e.timestamp >= s.timestamp AND e.timestamp < s.timestamp + make_interval(hours => ${STORY_HOURS})
          WHERE lower(e.attributes->>'category') IN ('account','site_change') AND lower(e.attributes->>'action') = ANY($4::text[])
       ) c WHERE (c.person OR c.visitor) AND NOT EXISTS (
         SELECT 1 FROM earlier o
          WHERE o.timestamp > c.timestamp - make_interval(hours => ${STORY_HOURS}) AND o.timestamp < c.timestamp + make_interval(hours => ${STORY_HOURS})
            AND (c.visitor_key IS NOT NULL OR o.timestamp > c.timestamp - make_interval(hours => ${UNKNOWN_COVER_HOURS}))
            AND o.person_key IS NOT DISTINCT FROM c.person_key AND o.visitor_key IS NOT DISTINCT FROM c.visitor_key
            AND (o.action = ANY($7::text[]) OR c.action <> ALL($7::text[])))
       ORDER BY c.id, (c.person AND c.visitor) DESC, c.signed_in DESC
     ) d ORDER BY d.timestamp, d.id`,
    [workspaceId, stored, suspiciousSignInRule.id, Object.keys(TAKEOVER_CHANGES), siteChangeRule.id, shared, [...WORST_CHANGES]])
  const ids: string[] = []
  const raised: Change[] = []
  for (const row of found.rows) {
    if (raised.some(other => other.person_key === row.person_key && other.visitor_key === row.visitor_key && row.timestamp.getTime() - other.timestamp.getTime() < (row.visitor_key ? STORY_HOURS : UNKNOWN_COVER_HOURS) * 3_600_000
      && (WORST_CHANGES.has(other.action) || !WORST_CHANGES.has(row.action)))) continue
    raised.push(row)
    ids.push(await insert(client, workspaceId, row.id, siteChangeRule, [
      `App: ${row.source}`,
      `What changed: ${TAKEOVER_CHANGES[row.action]}`,
      `Suspicious sign-in: ${row.signed_in.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
      linkedBy(row.person, row.visitor),
    ]))
  }
  return ids
}

/** Called while the workspace is locked and in the transaction that stored these events. */
export async function raiseStories(client: PoolClient, workspaceId: string, stored: string[]): Promise<string[]> {
  if (!stored.length) return []
  // Most apps send neither codes nor names, and then nothing below can match.
  const linked = (await client.query<{ id: string }>('SELECT id FROM events WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND (person_key IS NOT NULL OR visitor_key IS NOT NULL)', [workspaceId, stored])).rows.map(row => row.id)
  if (!linked.length) return []
  const usual = (await client.query<{ limit: string }>("SELECT current_setting('statement_timeout') AS limit")).rows[0].limit
  await client.query('SAVEPOINT stories')
  try {
    const limited = within(client, TIME_LIMIT_MS)
    const shared = (await limited.query<{ visitor_key: string }>(
      `SELECT v.visitor_key FROM (SELECT visitor_key, max(timestamp) AS latest FROM events WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND visitor_key IS NOT NULL GROUP BY visitor_key) v
        WHERE ${isShared('v.visitor_key', 'v.latest')}`, [workspaceId, linked])).rows.map(row => row.visitor_key)
    const ids: string[] = []
    for (let round = 0; round < MOST_ROUNDS; round++) {
      const found = await suspiciousSignIns(limited, workspaceId, linked, shared)
      ids.push(...found)
      if (!found.length) break
    }
    ids.push(...await changesAfter(limited, workspaceId, linked, shared))
    await client.query("SELECT set_config('statement_timeout', $1, true)", [usual])
    await client.query('RELEASE SAVEPOINT stories')
    return ids
  } catch (error) {
    // Also puts the usual time limit back.
    await client.query('ROLLBACK TO SAVEPOINT stories')
    console.error(JSON.stringify({ level: 'error', event: 'stories.skipped', code: (error as { code?: string }).code ?? 'unknown' }))
    return []
  }
}

/** Everything the same account or visitor did within a day of a finding. Null when the finding does not exist. */
export async function readStory(client: PoolClient, workspaceId: string, findingId: string): Promise<FindingStory | null> {
  type Anchor = { rule_id: string; id: string; timestamp: Date; person_key: string | null; visitor_key: string | null; shared: boolean }
  const anchor = (await client.query<Anchor>(
    `SELECT f.rule_id, e.id, e.timestamp, e.person_key, e.visitor_key, ${isShared('e.visitor_key', 'e.timestamp')} AS shared
       FROM findings f JOIN events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid WHERE f.workspace_id = $1 AND f.id = $2`, [workspaceId, findingId])).rows[0]
  if (!anchor) return null
  const people = new Set([anchor.person_key]), visitors = new Set([anchor.shared ? null : anchor.visitor_key])
  if (anchor.rule_id === siteChangeRule.id) {
    // The sign-in can have come from another address, or in another app, than the change it led to.
    const before = (await client.query<{ person_key: string | null; visitor_key: string | null; shared: boolean }>(
      `SELECT s.person_key, s.visitor_key, ${isShared('s.visitor_key', 's.timestamp')} AS shared FROM findings f JOIN events s ON s.workspace_id = f.workspace_id AND s.id = f.event_uuid
        WHERE f.workspace_id = $1 AND f.rule_id = $2 AND s.timestamp <= $3 AND s.timestamp > $3::timestamptz - make_interval(hours => ${STORY_HOURS})
          AND (s.person_key = $4 OR s.visitor_key = $5) ORDER BY s.timestamp DESC LIMIT 1`,
      [workspaceId, suspiciousSignInRule.id, anchor.timestamp, anchor.person_key, anchor.shared ? null : anchor.visitor_key])).rows[0]
    if (before) { people.add(before.person_key); visitors.add(before.shared ? null : before.visitor_key) }
  }
  const values = [workspaceId, [...people].filter(Boolean), [...visitors].filter(Boolean), anchor.timestamp, anchor.id]
  if (!(values[1] as string[]).length && !(values[2] as string[]).length) return { steps: [], more: false }
  const side = (condition: string, order: string) => client.query<LinkedRow>(
    `SELECT e.event, e.source, e.timestamp, COALESCE(e.person_key = ANY($2::text[]), false) AS person, COALESCE(e.visitor_key = ANY($3::text[]), false) AS visitor, e.id = $5 AS trigger
       FROM events e WHERE e.workspace_id = $1 AND (e.person_key = ANY($2::text[]) OR e.visitor_key = ANY($3::text[])) AND ${condition}
      ORDER BY e.timestamp ${order}, e.id ${order} LIMIT ${MOST_LINKED}`, values)
  const before = (await side(`(e.timestamp, e.id) <= ($4::timestamptz, $5::uuid) AND e.timestamp > $4::timestamptz - make_interval(hours => ${STORY_HOURS})`, 'DESC')).rows
  const after = (await side(`(e.timestamp, e.id) > ($4::timestamptz, $5::uuid) AND e.timestamp < $4::timestamptz + make_interval(hours => ${STORY_HOURS})`, 'ASC')).rows
  const steps = storySteps([...before.reverse(), ...after])
  const shown = steps.reduce((sum, step) => sum + step.count, 0)
  return { steps, more: before.length === MOST_LINKED || after.length === MOST_LINKED || shown < before.length + after.length }
}
