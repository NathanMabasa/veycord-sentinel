import { createHash } from 'node:crypto'
import { Masker } from './mask.js'

/** What the store hands over: real values, already limited to one workspace. */
export type FactEvent = { event: string; outcome: string | null; source: string; host: string; user: string | null; address: string | null; count: number; first: string; last: string; trigger: boolean }
export type FindingFacts = {
  id: string; name: string; severity: string; status: string; techniqueId: string; reason: string; evidence: string[]; at: string
  events: FactEvent[]
  /** Everything this address did in the 30 days before the finding. Null when the event had no address. */
  sameAddress: { address: string; events: number; people: number; apps: number } | null
}
export type CaseFacts = {
  id: string; title: string; note: string; status: string; disposition: string; createdAt: string
  members: string[]
  activity: { kind: string; at: string; summary: string }[]
  finding: FindingFacts | null
}
export type BriefingItem = { kind: 'finding' | 'outage' | 'key'; id: string; title: string; severity: string | null; source: string | null; at: string; ongoing: boolean }

/** Shown beside the answer with the real values, under the same number the model was given. */
export type Evidence = { number: number; title: string; detail: string; at: string | null; item?: { kind: BriefingItem['kind']; id: string } }
export type Bundle = { facts: string; hash: string; evidence: Evidence[]; masker: Masker }

/** Keeps the cost of one answer predictable, so a workspace with long records cannot use up everyone's daily allowance. */
export const MAX_FACTS_BYTES = 3_500
type Room = { events: number; details: number; text: number; note: number; activity: number }
const ROOMS: Room[] = [
  { events: 8, details: 8, text: 300, note: 2500, activity: 12 }, { events: 6, details: 6, text: 200, note: 1500, activity: 8 },
  { events: 4, details: 4, text: 140, note: 900, activity: 5 }, { events: 2, details: 2, text: 90, note: 400, activity: 3 }, { events: 1, details: 1, text: 50, note: 150, activity: 1 },
]
/** Tries again with less room until it fits. Every pass starts clean, so labels and evidence numbers stay in order. */
function bundle(build: (masker: Masker, evidence: Evidence[], room: Room) => unknown): Bundle {
  for (const room of ROOMS) {
    const masker = new Masker(), evidence: Evidence[] = []
    const facts = JSON.stringify(build(masker, evidence, room))
    if (Buffer.byteLength(facts) > MAX_FACTS_BYTES && room !== ROOMS.at(-1)) continue
    masker.keepOnly(facts)
    return { facts, hash: createHash('sha256').update(facts).digest('hex'), evidence, masker }
  }
  throw new Error('No room left')
}
const minute = (value: string) => `${value.slice(0, 16).replace('T', ' ')} UTC`
/** A cut in the middle of "Person 12" would name someone else. */
const cut = (text: string, limit: number) => text.length <= limit ? text : `${text.slice(0, limit).replace(/\s?\S*(?:(?:Person|Address|Device|App|Website) \d*)?$/, '')} (shortened)`
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

function findingParts(masker: Masker, finding: FindingFacts, evidence: Evidence[], room: Room) {
  // The record that raised the finding always stays.
  const chosen = finding.events.length > room.events ? finding.events.filter((item, index) => item.trigger || index < room.events - 1).slice(0, room.events) : finding.events
  // Labels first, so a name in one field is also recognised inside the free text of another.
  for (const item of chosen) {
    if (item.user) masker.label('Person', item.user)
    if (item.address) masker.label('Address', item.address)
    masker.label('Device', item.host); masker.label('App', item.source)
  }
  const events = chosen.map(item => {
    const number = evidence.push({ number: evidence.length + 1, title: item.count > 1 ? `${item.event} (${item.count} times)` : item.event, detail: [item.source, item.user, item.address].filter(Boolean).join(', '), at: item.first })
    const minutes = Math.round((Date.parse(item.last) - Date.parse(item.first)) / 60_000)
    return {
      evidence: number, event: cut(masker.event(item.event), room.text), ...(item.outcome ? { outcome: masker.event(item.outcome) } : {}), times: item.count, at: minute(item.first), ...(minutes ? { overMinutes: minutes } : {}),
      app: masker.label('App', item.source), device: masker.label('Device', item.host), ...(item.user ? { person: masker.label('Person', item.user) } : {}), ...(item.address ? { address: masker.label('Address', item.address) } : {}),
      ...(item.trigger ? { raisedTheFinding: true } : {}),
    }
  })
  const other = finding.sameAddress
  const spread = other && {
    evidence: evidence.push({ number: evidence.length + 1, title: 'Same address, in the 30 days before this', detail: `${plural(other.events, 'event')}, ${plural(other.people, 'account')}, ${plural(other.apps, 'app')}`, at: null }),
    address: masker.label('Address', other.address), daysBefore: 30, events: other.events, differentAccounts: other.people, differentApps: other.apps,
  }
  return {
    finding: { name: cut(masker.text(finding.name), room.text), severity: finding.severity, status: finding.status, technique: masker.text(finding.techniqueId), why: cut(masker.text(finding.reason), room.text), details: finding.evidence.slice(0, room.details).map(item => cut(masker.text(item), room.text)) },
    events, ...(spread ? { sameAddress: spread } : {}),
  }
}

export const findingBundle = (finding: FindingFacts): Bundle => bundle((masker, evidence, room) => findingParts(masker, finding, evidence, room))

export const caseBundle = (item: CaseFacts): Bundle => bundle((masker, evidence, room) => {
  for (const name of item.members) masker.label('Person', name, true)
  const linked = item.finding ? findingParts(masker, item.finding, evidence, room) : null
  const from = item.note.length > room.note ? item.note.slice(-room.note) : item.note
  // Line by line, so one line that is dropped does not take the rest of the note with it.
  const note = from.split(/\r?\n/).slice(-40).map(line => masker.text(line)).filter(Boolean)
  if (note.length) evidence.push({ number: evidence.length + 1, title: 'Case notes', detail: from === item.note ? 'All of the notes were read' : `Only the last ${room.note.toLocaleString('en')} characters were read`, at: null })
  const noteNumber = evidence.length
  const activity = item.activity.slice(-room.activity).map(entry => ({
    evidence: evidence.push({ number: evidence.length + 1, title: entry.summary, detail: 'Case activity', at: entry.at }),
    kind: entry.kind, at: minute(entry.at), summary: cut(masker.text(entry.summary), room.text),
  }))
  return { case: { title: cut(masker.text(item.title), room.text), status: item.status, decision: item.disposition, opened: minute(item.createdAt) }, ...(note.length ? { notes: { evidence: noteNumber, lines: note } } : {}), activity, ...(linked ?? {}) }
})

export const briefingBundle = (items: BriefingItem[]): Bundle => bundle((masker, evidence, room) => ({
  needsAttention: items.map(item => {
    const number = evidence.push({ number: evidence.length + 1, title: item.title, detail: item.source ?? '', at: item.at, item: { kind: item.kind, id: item.id } })
    // Website addresses here were added by an administrator, not taken from an event.
    const place = item.kind === 'outage' ? masker.label('Website', item.title, true) : item.source ? masker.label('App', item.source) : null
    return {
      evidence: number, type: { finding: 'open finding', outage: 'website outage', key: 'app key about to expire' }[item.kind],
      ...(item.kind === 'finding' ? { name: cut(masker.text(item.title), room.text), severity: item.severity } : {}), ...(place ? { [item.kind === 'outage' ? 'website' : 'app']: place } : {}),
      at: minute(item.at), ...(item.kind === 'outage' ? { stillDown: item.ongoing } : {}),
    }
  }),
}))
