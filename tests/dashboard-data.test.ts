import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildCountryLookup, loadCountryLookup } from '../server/geo/country-lookup.js'
import { combineAttackOrigins } from '../server/attack-origins.js'
import { parseBugReport } from '../server/identity/bug-report.js'
import { starterRules } from '../server/detections.js'
import { buildMatrix, TECHNIQUES, WEB_RUNTIME_TECHNIQUES } from '../src/features/workspace/overview/mitre.js'
import { writeBrief, type BriefInput } from '../src/features/workspace/overview/brief.js'
import { when } from '../src/features/workspace/when.js'
import { parsePreferences, parseRecentSearches, searchScopeFor } from '../src/features/workspace/preferences.js'
import { lastHours } from '../src/features/workspace/time-range.js'

// Synthetic ranges only: documentation and private blocks, never real allocations.
const SYNTHETIC = [
  '10.0.0.0,10.255.255.255,ZZ',
  '192.0.2.0,192.0.2.255,ZA',
  '198.51.100.0,198.51.100.255,NL',
  '203.0.113.0,203.0.113.255,BR',
  '2001:db8::,2001:db8:0:ffff:ffff:ffff:ffff:ffff,DE',
  '2001:db8:1::,2001:db8:1:ffff:ffff:ffff:ffff:ffff,JP',
]

test('country lookup resolves IPv4, IPv6 and mapped addresses in-process and skips reserved rows', () => {
  const countryOf = buildCountryLookup(SYNTHETIC)
  assert.equal(countryOf('192.0.2.10'), 'ZA')
  assert.equal(countryOf('198.51.100.255'), 'NL')
  assert.equal(countryOf('203.0.113.1'), 'BR')
  assert.equal(countryOf('::ffff:192.0.2.7'), 'ZA')
  assert.equal(countryOf('2001:db8::1'), 'DE')
  assert.equal(countryOf('2001:db8:1:2::9'), 'JP')
  assert.equal(countryOf('10.1.2.3'), null)
  assert.equal(countryOf('192.0.3.1'), null)
  for (const value of ['', 'not-an-ip', '999.1.1.1', 'x'.repeat(100)]) assert.equal(countryOf(value), null)
})

test('country lookup refuses unsorted, overlapping or malformed data instead of guessing', () => {
  assert.throws(() => buildCountryLookup(['198.51.100.0,198.51.100.255,NL', '192.0.2.0,192.0.2.255,ZA']), /sorted/)
  assert.throws(() => buildCountryLookup(['192.0.2.0,192.0.2.255,ZA', '192.0.2.128,192.0.3.0,NL']), /sorted/)
  assert.throws(() => buildCountryLookup(['192.0.2.0,192.0.2.255,za']), /invalid/)
  assert.throws(() => buildCountryLookup(['192.0.2.255,192.0.2.0,ZA']), /invalid/)
  assert.throws(() => buildCountryLookup(['192.0.2.0,2001:db8::,ZA']), /invalid/)
})

test('country data loads only from an absolute .csv path', async () => {
  await assert.rejects(loadCountryLookup('relative.csv'), /absolute/)
  await assert.rejects(loadCountryLookup('/etc/passwd'), /absolute/)
  const fixture = fileURLToPath(new URL('./fixtures/geo-country-synthetic.csv', import.meta.url))
  const countryOf = await loadCountryLookup(fixture)
  assert.equal(countryOf('192.0.2.10'), 'ZA')
})

test('attack origins fold small and unknown counts and never exceed the country cap', () => {
  const result = combineAttackOrigins({
    sourceEvents: [{ country: 'NL', count: 5 }, { country: 'BR', count: 1 }, { country: 'ZZ', count: 2 }, { country: 'bad', count: 9 }],
    signInFailures: [{ country: 'BR', count: 1 }, { country: 'ZA', count: 3 }, { country: 'ZZ', count: 4 }, { country: 'US', count: -5 }],
    signInScope: 'workspace',
    lookupConfigured: true,
  })
  assert.deepEqual(result.countries, [
    { country: 'NL', sourceEvents: 5, signInFailures: 0 },
    { country: 'ZA', sourceEvents: 0, signInFailures: 3 },
  ])
  assert.deepEqual(result.other, { sourceEvents: 1, signInFailures: 1, countries: 1 })
  assert.deepEqual(result.unknown, { sourceEvents: 11, signInFailures: 4 })
  const mixed = combineAttackOrigins({
    sourceEvents: [{ country: 'NL', count: 40 }],
    signInFailures: [{ country: 'NL', count: 2 }, { country: 'ZA', count: 3 }],
    signInScope: 'workspace',
    lookupConfigured: true,
  })
  assert.deepEqual(mixed.countries, [{ country: 'NL', sourceEvents: 40, signInFailures: 0 }, { country: 'ZA', sourceEvents: 0, signInFailures: 3 }], 'two refused sign-ins never sit next to a busy country')
  assert.deepEqual(mixed.other, { sourceEvents: 0, signInFailures: 2, countries: 0 }, 'NL is listed, so it is not counted again as another country')
  const many = combineAttackOrigins({
    sourceEvents: Array.from({ length: 60 }, (_, index) => ({ country: String.fromCharCode(65 + Math.floor(index / 26)) + String.fromCharCode(65 + (index % 26)), count: 10 })),
    signInFailures: null,
    signInScope: 'unavailable',
    lookupConfigured: false,
  })
  assert.equal(many.countries.length, 30)
  assert.equal(many.other.countries, 30)
})

test('bug reports are normalised, bounded and refuse anything that looks like a credential', () => {
  const ok = parseBugReport({ page: 'overview', summary: '  Chart\u0000 does   not\nload ', details: 'Steps:\r\n\r\n\r\n1. Open Overview\u202E\n2. Wait' })
  assert.deepEqual(ok, { ok: true, report: { page: 'overview', summary: 'Chart does not load', details: 'Steps:\n\n1. Open Overview\n2. Wait' } })
  for (const value of [null, [], 'text', { page: 'overview', summary: 'ab', details: '' }, { page: 'admin', summary: 'Valid summary', details: '' },
    { page: 'overview', summary: 'Valid summary', details: 'x'.repeat(2001) }, { page: 'overview', summary: 'Valid summary', details: '', extra: true },
    { page: 'overview', summary: 5, details: '' }]) {
    assert.equal(parseBugReport(value).ok, false)
  }
  for (const secret of ['Bearer abcdefghijklmnopqrstuvwxyz', 'password: hunter2hunter2', 'token=' + 'A'.repeat(43), 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.x', '-----BEGIN PRIVATE KEY-----', 'ghp_' + 'a'.repeat(36)]) {
    const result = parseBugReport({ page: 'other', summary: 'Leaked value', details: secret })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.code, 'BUG_REPORT_SECRET')
  }
  assert.equal(parseBugReport({ page: 'other', summary: '\u{1F41B}a', details: '' }).ok, false, 'two characters, even if one is an emoji, are too short')
})

test('every detection rule technique has a named ATT&CK tactic in the overview matrix', () => {
  for (const rule of starterRules) assert.ok(TECHNIQUES[rule.techniqueId], `${rule.id} uses ${rule.techniqueId}, which the overview matrix does not name`)
  for (const id of WEB_RUNTIME_TECHNIQUES) assert.ok(TECHNIQUES[id], `${id} is missing from the overview matrix`)
})

test('the ATT&CK matrix counts unresolved findings and keeps unknown techniques apart', () => {
  const cells = buildMatrix(
    [{ id: 'VC-002', name: 'x', severity: 'medium', techniqueId: 'T1110' }, { id: 'P', name: 'policy', severity: 'low', techniqueId: 'Exposure policy' }],
    [
      { techniqueId: 'T1110', severity: 'medium', status: 'new' },
      { techniqueId: 'T1110', severity: 'high', status: 'investigating' },
      { techniqueId: 'T1110', severity: 'high', status: 'resolved' },
      { techniqueId: 'T9999', severity: 'low', status: 'new' },
      { techniqueId: 'not a technique', severity: 'high', status: 'new' },
    ],
  )
  const brute = cells.find(cell => cell.techniqueId === 'T1110')
  assert.deepEqual(brute && { findings: brute.findings, worst: brute.worst, tactic: brute.tactic, ruleCount: brute.ruleCount }, { findings: 2, worst: 'high', tactic: 'Credential Access', ruleCount: 1 })
  assert.equal(cells.find(cell => cell.techniqueId === 'T9999')?.tactic, 'Other')
  assert.equal(cells.some(cell => cell.techniqueId === 'Exposure policy' || cell.techniqueId === 'not a technique'), false)
})

test('browser preferences fall back to safe defaults for tampered or oversized values', () => {
  assert.deepEqual(parsePreferences(null), { defaultHours: 24, liveUpdates: true, reduceMotion: false })
  assert.deepEqual(parsePreferences('not json'), parsePreferences(null))
  assert.deepEqual(parsePreferences('x'.repeat(5000)), parsePreferences(null))
  const parsed = parsePreferences(JSON.stringify({ defaultHours: 9999, liveUpdates: false, reduceMotion: true, recentSearches: ['legacy'] }))
  assert.deepEqual(parsed, { defaultHours: 24, liveUpdates: false, reduceMotion: true }, 'legacy shared searches are never read back')
})

test('recent searches belong to one person in one workspace', () => {
  const mine = searchScopeFor('Analyst@college.example.test', 'w1')
  assert.equal(mine, searchScopeFor('analyst@college.example.test', 'w1'))
  assert.notEqual(mine, searchScopeFor('analyst@college.example.test', 'w2'))
  assert.notEqual(mine, searchScopeFor('other@college.example.test', 'w1'))
  assert.doesNotMatch(mine, /college|analyst/)
  const stored = JSON.stringify({ scope: mine, items: ['host-a', 7, '', 'y'.repeat(201), 'b', 'c', 'd', 'e', 'f', 'g'] })
  assert.deepEqual(parseRecentSearches(stored, mine), ['host-a', 'b', 'c', 'd', 'e', 'f'])
  assert.deepEqual(parseRecentSearches(stored, searchScopeFor('other@college.example.test', 'w1')), [])
  assert.deepEqual(parseRecentSearches(stored, ''), [], 'nobody signed in sees nothing')
  assert.deepEqual(parseRecentSearches('nope', mine), [])
})

test('report CSV cells cannot start a spreadsheet formula and keep quoting intact', async () => {
  const { csvCell, toCsv } = await import('../src/features/workspace/report-csv.js')
  for (const hostile of ['=HYPERLINK("https://evil.example.test","x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\r=1']) {
    const cell = csvCell(hostile)
    assert.doesNotMatch(cell.replace(/^"/, ''), /^[=+\-@\t\r]/, hostile)
  }
  // Some language versions of a spreadsheet read the wide forms as formulas too.
  for (const hostile of ['＝1+1', '＋1', '－1', '＠SUM(A1)']) assert.equal(csvCell(hostile), `"'${hostile}"`, hostile)
  assert.equal(csvCell('plain host'), 'plain host')
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell('say "hi"'), '"say ""hi"""')
  // Where a semicolon separates columns, quotes in the middle of a line do not hold a cell together.
  assert.equal(csvCell('a;=1+1'), '"a;\'=1+1"')
  assert.equal(csvCell('a; =1+1;@x'), '"a;\' =1+1;\'@x"')
  assert.equal(csvCell('\n=1+1'), '"\'\n\'=1+1"')
  assert.equal(csvCell('web;"=1+1;z'), '"web;\'""=1+1;z"')
  assert.equal(csvCell('web; second host'), '"web; second host"')
  assert.equal(csvCell(null), '')
  assert.equal(csvCell(42), '42')
  assert.equal(csvCell('bell\u0007char'), 'bellchar')
  assert.equal(toCsv(['a', 'b'], [['1', '=x']]), 'a,b\r\n1,"\'=x"\r\n')
})

test('short times stay clear: today, yesterday, this year, another year', () => {
  const now = new Date(2026, 0, 1, 9, 30).getTime(), at = (...parts: [number, number, number, number, number, number?]) => new Date(...parts).toISOString()
  assert.equal(when(at(2026, 0, 1, 7, 41), now), '07:41')
  assert.equal(when(at(2026, 0, 1, 0, 0, 5), now, true), '00:00:05', 'midnight is 00, never 24')
  assert.equal(when(at(2025, 11, 31, 19, 5), now), 'Yesterday, 19:05', 'yesterday can be last year')
  assert.equal(when(at(2025, 11, 30, 19, 5), now), '30 Dec 2025, 19:05')
  assert.equal(when(at(2026, 2, 4, 19, 5), new Date(2026, 5, 1).getTime()), '4 Mar, 19:05')
  for (const bad of ['', 'not a date', null]) assert.equal(when(bad, now), 'Unknown')
})

test('the headline puts the most serious thing first and never claims calm it has not checked', () => {
  const now = Date.parse('2026-11-18T12:00:00.000Z')
  const finding = (id: string, severity: 'high' | 'medium' | 'low', status: 'new' | 'investigating' | 'resolved' = 'new', timestamp = '2026-11-18T10:00:00.000Z') => ({ id, ruleId: 'VC-001', name: `Finding ${id}`, severity, status, timestamp })
  const calm: BriefInput = { findings: [], moreOpen: false, sitesDown: [], devicesWaiting: [], loading: [], failed: [], quietApps: [], outdated: false, eventsToday: 12, latestEventAt: '2026-11-18T11:59:00.000Z', storage: { percent: 40, refusedAt: null }, now }
  assert.match(writeBrief(calm).title, /^Nothing needs you today\.$/)
  assert.equal(writeBrief(calm).action, null)

  const busy = writeBrief({ ...calm, findings: [finding('old', 'high', 'new', '2026-11-17T10:00:00.000Z'), finding('low', 'low'), finding('done', 'high', 'resolved'), finding('newest', 'high', 'investigating')], sitesDown: ['shop.example.test'] })
  assert.equal(busy.title, 'Three things need you today.')
  assert.deepEqual(busy.action, { label: 'Review the first one', open: 'finding', id: 'newest' })
  assert.equal(writeBrief({ ...calm, sitesDown: ['shop.example.test'] }).title, 'One thing needs you today.')
  assert.equal(writeBrief({ ...calm, devicesWaiting: ['FIN-MBP-11'] }).action?.open, 'devices')
  assert.equal(writeBrief({ ...calm, findings: [finding('a', 'medium')] }).title, 'Nothing urgent right now.')

  const guessed = { ...finding('guessed', 'medium'), ruleId: 'VC-009', name: 'Sign-in worked after repeated failures' }
  const alone = writeBrief({ ...calm, findings: [finding('newer', 'medium', 'new', '2026-11-18T11:00:00.000Z'), guessed] })
  assert.deepEqual([alone.title, alone.action?.id], ['One thing needs you today.', 'guessed'], 'a password that may have been guessed never waits')
  assert.equal(alone.detail, 'Start with “Sign-in worked after repeated failures”. One more finding can wait.')
  assert.equal(writeBrief({ ...calm, findings: [guessed, finding('a', 'high')] }).action?.id, 'a')
  assert.match(writeBrief({ ...calm, findings: [finding('a', 'high'), finding('b', 'low'), finding('c', 'low')] }).detail, /Two more findings can wait\.$/)
  assert.doesNotMatch(writeBrief({ ...calm, findings: [finding('a', 'high'), finding('b', 'low')], moreOpen: true }).detail, /can wait/, 'not said about findings that were not loaded')

  for (const [name, unsure] of Object.entries<Partial<BriefInput>>({
    failed: { failed: ['websites'] }, loading: { loading: ['devices'] }, uncounted: { eventsToday: null }, silent: { eventsToday: 0 }, empty: { latestEventAt: null, eventsToday: 0 },
    'almost full': { storage: { percent: 80, refusedAt: null } }, 'events refused today': { storage: { percent: 70, refusedAt: '2026-11-18T01:00:00.000Z' } },
    'one quiet app': { quietApps: ['online-shop'] }, 'a failed update': { outdated: true },
    'more findings than were loaded': { findings: [finding('done', 'low', 'resolved')], moreOpen: true },
  })) assert.doesNotMatch(writeBrief({ ...calm, ...unsure }).title, /Nothing needs you today/, name)
  assert.deepEqual(writeBrief({ ...calm, findings: [finding('a', 'high')], storage: { percent: 100, refusedAt: '2026-11-18T01:00:00.000Z' } }).action, { label: 'See storage', open: 'operations' })
  assert.equal(writeBrief({ ...calm, storage: { percent: 84, refusedAt: null } }).title, 'Your workspace is 84% full.')
  assert.match(writeBrief({ ...calm, storage: { percent: 40, refusedAt: '2026-11-16T01:00:00.000Z' } }).title, /^Nothing needs you today/)
  assert.match(writeBrief({ ...calm, findings: [finding('a', 'low')], failed: ['websites'] }).detail, /websites could not be checked/)
  assert.match(writeBrief({ ...calm, quietApps: ['online-shop', 'office-login'] }).detail, /^online-shop and office-login sent nothing in the last 24 hours\.$/)
})

test('a time range is exactly as long as it says, even when the clock ticks while it is made', () => {
  const RealDate = Date
  let tick = RealDate.UTC(2026, 0, 15)
  class TickingDate extends RealDate {
    constructor(value?: number | string) { super(value ?? tick++) }
    static override now() { return tick++ }
  }
  globalThis.Date = TickingDate as DateConstructor
  try {
    for (const hours of [1, 24, 168, 720]) {
      const { from, to } = lastHours(hours)
      assert.equal(RealDate.parse(to) - RealDate.parse(from), hours * 3_600_000)
    }
  } finally { globalThis.Date = RealDate }
})
