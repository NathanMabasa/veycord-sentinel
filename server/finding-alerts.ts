import type { FindingAlertSchedule, FindingEmail, FindingEmailLevel } from './data-model.js'
import { getFindingGuidance } from './finding-guidance.js'

const TICK_MS = 5_000
const BATCH = 10
/** One workspace whose address stopped working must not hold up the others. Several in a row means email itself is down. */
const MOST_FAILURES = 3

export type FindingMessage = { subject: string; preview: string; heading: string; paragraphs: string[]; facts: [label: string, value: string][]; note: string; text: string }

const at = (value: string) => `${value.slice(0, 10)} at ${value.slice(11, 16)} UTC`

/** Our own words, the app's name and a count. Addresses, account names and event text stay in the workspace. */
export function findingMessage({ ruleId, name, severity, source, firstSeenAt, count }: FindingEmail): FindingMessage {
  const guidance = getFindingGuidance(ruleId)
  const app = source.replace(/\p{C}/gu, '')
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
  const paragraphs = [level === 'off' ? 'An administrator turned off emails about findings for your workspace. Findings still appear in the workspace and under the bell.' : 'An administrator changed your workspace to send emails about high severity findings only.', 'If nobody on your team did this, turn them back on in Settings, then check the activity log in Operations to see which account it was.']
  const facts: [string, string][] = [['Emails now', level === 'off' ? 'Off' : 'High only']]
  return { subject: heading, preview: paragraphs[0], heading, paragraphs, facts, note: '', text: [heading, ...paragraphs, `${facts[0][0]}: ${facts[0][1]}`].join('\n\n') }
}
/** Emails every administrator about each reduction. Past five an hour a reduction is refused, so none happens unannounced and nobody is flooded. */
export function createLevelNotice(send: (workspaceId: string, message: FindingMessage) => Promise<{ sent: number; failed: number }>, alert: (event: string) => void = () => {}, now: () => number = Date.now) {
  const recent = new Map<string, number[]>()
  const of = (workspaceId: string) => (recent.get(workspaceId) ?? []).filter(at => now() - at < 3_600_000)
  return {
    allowed: (workspaceId: string) => of(workspaceId).length < 5,
    tell(workspaceId: string, level: FindingEmailLevel) {
      for (const key of [...recent.keys()]) if (!of(key).length) recent.delete(key)
      recent.set(workspaceId, [...of(workspaceId), now()])
      void send(workspaceId, levelMessage(level)).then(({ sent, failed }) => { if (!sent || failed) alert('findings.notice_failed') }, () => { alert('findings.notice_failed') })
    },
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
