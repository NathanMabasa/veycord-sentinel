import type { ConnectionWatchStore, FindingAlertSchedule, FindingEmail, FindingEmailLevel } from './data-model.js'
import { getFindingGuidance } from './finding-guidance.js'
import { weeklyOffMessage } from './weekly-email.js'

const TICK_MS = 5_000
const BATCH = 10
/** The first look waits as long, so that after an outage of ours the apps come back before anyone is told that they are quiet. */
const WATCH_MS = 30 * 60_000
/** One workspace whose address stopped working must not hold up the others. Several in a row means email itself is down. */
const MOST_FAILURES = 3

export type FindingMessage = { subject: string; preview: string; heading: string; paragraphs: string[]; facts: [label: string, value: string][]; note: string; text: string; /** Findings, unless something else is meant. */ page?: 'operations' | 'sources' | 'overview'; /** A warning, unless something else is meant. */ tone?: 'brand' | 'warning' }

const at = (value: string) => `${value.slice(0, 10)} at ${value.slice(11, 16)} UTC`

const REFUSED = 'Events that are refused are not checked, so an attack could be missed.'
const STORAGE: Record<string, string> = {
  'VC-STORAGE-FULL': `Your workspace ran out of space, so some events from your apps were refused. ${REFUSED}`,
  'VC-STORAGE-SHARE': `One of your apps filled the 80% of the space that a single app may use, so some of its events were refused. The rest stays free for your other apps. ${REFUSED}`,
  'VC-STORAGE-LOW': 'Your workspace is more than 80% full. When the space runs out, the oldest failed sign-ins are removed first. Those that led to a finding, or are in a case, stay.',
}
function storageMessage(what: string, heading: string): FindingMessage {
  const paragraphs = [
    what,
    'What to do first: open Operations to see the space you use, then find the app that sends the most and let it send fewer routine events. Events are also removed by themselves when they reach the end of the time you keep them.',
  ]
  return { subject: heading, preview: paragraphs[0], heading, paragraphs, facts: [], note: '', text: [heading, ...paragraphs].join('\n\n'), page: 'operations' }
}

const UNCHECKED = 'While nothing arrives, Veycord cannot notice an attack on this app.'
type ConnectionText = { heading: (app: string) => string; moment: string; what: string; first: string }
const CONNECTION: Record<string, ConnectionText> = {
  'VC-APP-QUIET': { heading: app => `${app} went quiet`, moment: 'Last contact', what: `This app has sent nothing for longer than usual. ${UNCHECKED} It can also be harmless, for example when nobody used the app.`, first: 'check that the app is running and that its connection to Veycord is still switched on. Then sign in to the app once and see whether an event arrives.' },
  'VC-KEY-ENDING': { heading: app => `The key for ${app} ends soon`, moment: 'Key ends', what: 'This app uses a key to send events to Veycord. When the key ends, its events are refused.', first: 'open Sources, choose Replace key for this app, and put the new key in the app.' },
  'VC-KEY-ENDED': { heading: app => `The key for ${app} has ended`, moment: 'Key ended', what: `Events from this app are now refused. ${UNCHECKED}`, first: 'open Sources, choose Replace key for this app, and put the new key in the app. If you already made a new key, check that the app uses it. If you no longer use the app, you can ignore this email.' },
}
function connectionMessage(text: ConnectionText, app: string, moment: string): FindingMessage {
  const heading = text.heading(app)
  const paragraphs = [text.what, `What to do first: ${text.first}`]
  const facts: [string, string][] = [['App', app], [text.moment, at(moment)]]
  return { subject: heading, preview: paragraphs[0], heading, paragraphs, facts, note: '', text: [heading, ...paragraphs, facts.map(([label, value]) => `${label}: ${value}`).join('\n')].join('\n\n'), page: 'sources' }
}

/** Our own words, the app's name and a count. Addresses, account names and event text stay in the workspace. */
export function findingMessage({ ruleId, name, severity, source, firstSeenAt, count }: FindingEmail): FindingMessage {
  if (Object.hasOwn(STORAGE, ruleId)) return storageMessage(STORAGE[ruleId], name)
  const app = source.replace(/\p{C}/gu, '')
  if (Object.hasOwn(CONNECTION, ruleId)) return connectionMessage(CONNECTION[ruleId], app, firstSeenAt)
  const guidance = getFindingGuidance(ruleId)
  const level = severity === 'high' ? 'High' : 'Medium'
  const paragraphs = guidance ? [`${guidance.meaning} ${guidance.whyItMatters}`, `What to do first: ${guidance.nextSteps[0]}`] : ['One of your rules noticed something. A finding is a reason to look, not proof of an attack.']
  const facts: [string, string][] = [['App', app], ['Severity', level], ['First seen', at(firstSeenAt)], ['Findings', count.toLocaleString('en')]]
  const note = 'If this keeps happening on the same app, we will not email you about it again for six hours. Every finding is still in your workspace.'
  return { subject: `${level}: ${name}`, preview: `${count === 1 ? 'A new finding' : `${count.toLocaleString('en')} new findings`} in your workspace.`, heading: name, paragraphs, facts, note, text: [name, ...paragraphs, facts.map(([label, value]) => `${label}: ${value}`).join('\n'), note].join('\n\n') }
}

const RANK: Record<FindingEmailLevel, number> = { off: 0, high: 1, medium: 2 }
export const isLower = (next: FindingEmailLevel, previous: FindingEmailLevel) => RANK[next] < RANK[previous]
/** Tells every administrator, so nobody can quietly switch off the warnings before an attack. */
export function levelMessage(level: FindingEmailLevel): FindingMessage {
  const heading = level === 'off' ? 'Finding emails were turned off' : 'Finding emails were reduced'
  const paragraphs = [level === 'off' ? 'An administrator turned off emails about findings and connected apps for your workspace. They still appear in the workspace and under the bell.' : 'An administrator changed your workspace to send emails about high severity findings and apps that stopped only.', 'If nobody on your team did this, turn them back on in Settings, then check the activity log in Operations to see which account it was.']
  const facts: [string, string][] = [['Emails now', level === 'off' ? 'Off' : 'High only']]
  return { subject: heading, preview: paragraphs[0], heading, paragraphs, facts, note: '', text: [heading, ...paragraphs, `${facts[0][0]}: ${facts[0][1]}`].join('\n\n') }
}
/** Emails every administrator about each reduction. The database refuses a sixth in 24 hours, so none happens unannounced and nobody is flooded. */
export function createLevelNotice(send: (workspaceId: string, message: FindingMessage) => Promise<{ sent: number; failed: number }>, alert: (event: string) => void = () => {}) {
  return (workspaceId: string, change: FindingEmailLevel | 'weekly-off') => {
    void send(workspaceId, change === 'weekly-off' ? weeklyOffMessage() : levelMessage(change)).then(({ sent, failed }) => { if (!sent || failed) alert('findings.notice_failed') }, () => { alert('findings.notice_failed') })
  }
}

/** Apart from the website checks, because findings need emails on installations that do not watch websites. */
export function createFindingMailer({ store, notify, alert = () => {} }: { store: FindingAlertSchedule; notify: (email: FindingEmail) => Promise<{ sent: number; failed: number }>; alert?: (event: string) => void }) {
  let stopping = false
  let running: Promise<void> | null = null
  const tick = () => running ??= (async () => {
    try {
      // One at a time, so stopping never leaves a pile of claimed emails behind.
      let failures = 0
      for (let count = 0; count < BATCH && !stopping; count++) {
        const [email] = await store.claimFindingEmails(1)
        if (!email) return
        const { sent, failed } = await notify(email).catch(() => ({ sent: 0, failed: 1 }))
        if (!sent || failed) alert('findings.email_failed')
        await store.finishFindingEmail(email, sent)
        failures = sent ? 0 : failures + 1
        if (failures === MOST_FAILURES) return
      }
    } catch { alert('findings.schedule_failed') } finally { running = null }
  })()
  return {
    tick,
    start() {
      const timer = setInterval(() => { void tick() }, TICK_MS)
      timer.unref()
      return async () => { stopping = true; clearInterval(timer); await running }
    },
  }
}

/** Runs without email as well, because the alerts also appear under the bell. */
export function createConnectionWatch({ store, alert = () => {} }: { store: ConnectionWatchStore; alert?: (event: string) => void }) {
  let running: Promise<void> | null = null
  const tick = () => running ??= store.raiseConnectionAlerts().catch(() => { alert('connections.schedule_failed') }).finally(() => { running = null })
  return {
    start() {
      const timer = setInterval(() => { void tick() }, WATCH_MS)
      timer.unref()
      return async () => { clearInterval(timer); await running }
    },
  }
}
