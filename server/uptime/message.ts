import type { UptimeEmail } from '../data-model.js'
import { CHECK_REASONS } from './reasons.js'

const at = (value: string) => `${value.slice(0, 10)} at ${value.slice(11, 16)} UTC`
export function lasted(from: string, to: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  const parts = [[Math.floor(minutes / 1440), 'day'], [Math.floor(minutes / 60) % 24, 'hour'], [minutes % 60, 'minute']] as const
  return parts.filter(([count]) => count > 0).slice(0, 2).map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' ')
}

export function uptimeMessage({ kind, host, outage, certificateExpiresAt }: UptimeEmail): { subject: string; lines: string[] } | null {
  if (kind === 'certificate' && certificateExpiresAt) return { subject: `The certificate for ${host} ends soon`, lines: [
    `The HTTPS certificate for ${host} ends on ${at(certificateExpiresAt)}.`, 'After that, browsers will warn visitors away. Renew it before then. If this address leads to another website, check that one too.'] }
  if (kind === 'down' && outage) return { subject: `${host} is down`, lines: [
    `${host} has not worked since ${at(outage.startedAt)}.`, `Two checks in a row failed: ${CHECK_REASONS[outage.reason]}${outage.status ? ` (HTTP ${outage.status})` : ''}.`, 'We will email you once more when it is back.'] }
  if (kind === 'up' && outage?.endedAt) return { subject: `${host} is back up`, lines: [
    `${host} answered again on ${at(outage.endedAt)}.`, `It was down for about ${lasted(outage.startedAt, outage.endedAt)}.`] }
  return null
}
