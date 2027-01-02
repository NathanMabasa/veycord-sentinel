import type { WeeklyEmail, WeeklyEmailSchedule } from './data-model.js'
import type { FindingMessage } from './finding-alerts.js'

const TICK_MS = 60_000
const BATCH = 10
/** As for findings: several in a row means email itself is down, so the other workspaces keep their tries. */
const MOST_FAILURES = 3
const MOST_NAMED = 5

const plain = (value: string) => value.replace(/\p{C}/gu, '')
const number = (value: number) => value.toLocaleString('en')
const day = (value: number) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const percent = (value: number) => value <= 0 ? 'None' : value < 0.01 ? 'Less than 1%' : `${Math.min(Math.floor(value * 100), 100)}%`

/** Counts, our own rule names and the names of apps. Addresses, account names and event text stay in the workspace. */
export function weeklyMessage({ week, events, high, medium, low, open, most, stopped, fullness, refused }: WeeklyEmail, workspace: string): FindingMessage {
  const found = high + medium + low, end = Date.parse(week)
  const findings = found === 1 ? '1 finding' : `${number(found)} findings`
  const silent = stopped.length === 1 ? '1 app stopped sending' : `${number(stopped.length)} apps stopped sending`
  const named = stopped.slice(0, MOST_NAMED).map(plain).join(', ') + (stopped.length > MOST_NAMED ? ` and ${number(stopped.length - MOST_NAMED)} more` : '')
  const paragraphs = [
    found === 0 && refused ? 'No rule matched the events that were kept last week. That says nothing about the events that were refused.'
      : events === 0 && found === 0 ? 'No events arrived last week, so there was nothing to check.'
      : found === 0 ? 'No rule matched anything your apps sent last week. That is a good sign, not proof that nothing happened.'
      : open === 0 ? `Veycord found ${findings} last week, and your team resolved ${found === 1 ? 'it' : 'all of them'}.`
      : `Veycord found ${findings} last week. ${open === found ? found === 1 ? 'It is' : 'All of them are' : open === 1 ? '1 is' : `${number(open)} are`} still open.${open === 1 ? '' : ' Start with the most serious one.'}`,
  ]
  if (stopped.length) paragraphs.push(`Nothing arrives from ${named}. Until it does, Veycord cannot notice an attack there. Check that the app is running and that its key still works.`)
  if (refused) paragraphs.push('Some events were refused because there was no space for them. Events that are refused are not checked, so an attack could be missed. Open Operations to see which app sends the most.')
  else if (fullness > 0.8) paragraphs.push('Your workspace is more than 80% full. Open Operations to see which app sends the most.')
  const facts: [string, string][] = [
    ['Workspace', plain(workspace)],
    ['Week', `${day(end - 7 * 86_400_000)} to ${day(end)}`],
    ['Findings', found ? [[high, 'high'], [medium, 'medium'], [low, 'low']].filter(([count]) => count).map(([count, level]) => `${number(Number(count))} ${level}`).join(', ') : 'None'],
    ...most.map((item, index): [string, string] => [index ? '' : 'Most often', `${plain(item.name)} on ${plain(item.source)}: ${number(item.count)}`]),
    ['Events kept', number(events)],
    ['Apps that stopped', stopped.length ? named : 'None'],
    ['Space used', percent(fullness)],
  ]
  // The name of a workspace is a fact below and never the subject, or anyone could write the headline of our email.
  const heading = 'Your week in Veycord'
  return {
    subject: `${heading}: ${stopped.length ? `${silent}, ${findings}` : found ? findings : refused ? 'some events were refused' : 'no findings'}`,
    preview: paragraphs[0], heading, paragraphs, facts, note: '',
    text: [heading, ...paragraphs, facts.map(([label, value]) => label ? `${label}: ${value}` : `  ${value}`).join('\n')].join('\n\n'),
    page: open ? undefined : stopped.length ? 'sources' : refused ? 'operations' : 'overview',
    tone: open || stopped.length || refused || fullness > 0.8 ? 'warning' : 'brand',
  }
}

/** Emails every administrator when one of them turns the summary off. The database allows that five times in 24 hours. */
export function weeklyOffMessage(): FindingMessage {
  const heading = 'The weekly summary was turned off'
  const paragraphs = ['An administrator turned off the Monday summary for your workspace. Emails about findings are a separate setting and did not change.', 'If nobody on your team did this, turn it back on in Settings, then check the activity log in Operations to see which account it was.']
  return { subject: heading, preview: paragraphs[0], heading, paragraphs, facts: [], note: '', text: [heading, ...paragraphs].join('\n\n') }
}

/** Looks every minute, which costs one small question outside Monday morning. */
export function createWeeklyMailer({ store, notify, alert = () => {} }: { store: WeeklyEmailSchedule; notify: (email: WeeklyEmail) => Promise<{ sent: number; failed: number }>; alert?: (event: string) => void }) {
  let stopping = false
  let running: Promise<void> | null = null
  const tick = () => running ??= (async () => {
    try {
      // One at a time, so stopping never leaves a pile of claimed emails behind.
      let failures = 0
      for (let count = 0; count < BATCH && !stopping; count++) {
        const email = await store.claimWeeklyEmail()
        if (!email) return
        const { sent, failed } = await notify(email).catch(() => ({ sent: 0, failed: 1 }))
        if (!sent || failed) alert('weekly.email_failed')
        await store.finishWeeklyEmail(email.workspaceId, sent)
        failures = sent ? 0 : failures + 1
        if (failures === MOST_FAILURES) return
      }
    } catch { alert('weekly.schedule_failed') } finally { running = null }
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
