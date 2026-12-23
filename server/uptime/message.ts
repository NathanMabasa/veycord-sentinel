import type { UptimeEmail } from '../data-model.js'
import { CHECK_REASONS } from './reasons.js'

const at = (value: string) => `${value.slice(0, 10)} at ${value.slice(11, 16)} UTC`
export function lasted(from: string, to: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  const parts = [[Math.floor(minutes / 1440), 'day'], [Math.floor(minutes / 60) % 24, 'hour'], [minutes % 60, 'minute']] as const
  return parts.filter(([count]) => count > 0).slice(0, 2).map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' ')
}

const capital = (value: string) => value[0].toUpperCase() + value.slice(1)

/** `lines` is the plain text version. The designed email shows the summary and the facts instead. */
export type UptimeMessage = { subject: string; host: string; tone: 'bad' | 'good' | 'warning'; lines: string[]; summary: string; facts: [label: string, value: string][] }

export function uptimeMessage({ kind, host, outage, certificateExpiresAt }: UptimeEmail): UptimeMessage | null {
  if (kind === 'certificate' && certificateExpiresAt) {
    const advice = 'browsers will warn visitors away. Renew it before then. If this address leads to another website, check that one too.'
    return { subject: `The certificate for ${host} ends soon`, host, tone: 'warning', lines: [`The HTTPS certificate for ${host} ends on ${at(certificateExpiresAt)}.`, `After that, ${advice}`],
      summary: `When the certificate ends, ${advice}`, facts: [['Website', host], ['Ends', at(certificateExpiresAt)]] }
  }
  if (kind === 'down' && outage) {
    const reason = `${CHECK_REASONS[outage.reason]}${outage.status ? ` (HTTP ${outage.status})` : ''}`
    const next = 'We will email you once more when it is back.'
    return { subject: `${host} is down`, host, tone: 'bad', lines: [`${host} has not worked since ${at(outage.startedAt)}.`, `Two checks in a row failed: ${reason}.`, next],
      summary: `Two checks in a row failed. ${next}`, facts: [['Website', host], ['Down since', at(outage.startedAt)], ['What happened', capital(reason)]] }
  }
  if (kind === 'up' && outage?.endedAt) {
    const length = lasted(outage.startedAt, outage.endedAt)
    return { subject: `${host} is back up`, host, tone: 'good', lines: [`${host} answered again on ${at(outage.endedAt)}.`, `It was down for about ${length}.`],
      summary: 'The website is answering again.', facts: [['Website', host], ['Down from', at(outage.startedAt)], ['Back', at(outage.endedAt)], ['Lasted about', length]] }
  }
  return null
}
