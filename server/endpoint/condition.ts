import type { Endpoint, EndpointCause, EndpointCondition } from '../data-model.js'

const MINUTE_MS = 60_000
export const QUIET_AFTER_MS = 60 * MINUTE_MS
/** osquery sends within seconds of approval, but can wait five minutes after a run of refusals. */
export const STARTING_FOR_MS = 10 * MINUTE_MS

type Facts = Pick<Endpoint, 'status' | 'approvedAt' | 'lastSeenAt' | 'lastRecordAt'> & {
  /** When the newest recorded program started, by the device's clock. */
  lastStartedAt: string | null
  healthReason: EndpointCause | null; healthReportedAt: string | null
}

/** Contact is judged before records, so a sleeping laptop is not reported as a blocked one. */
export function endpointCondition(device: Facts, now: number): { condition: EndpointCondition; cause: EndpointCause | null } {
  const age = (value: string | null) => value === null ? Infinity : now - Date.parse(value)
  const plain = (condition: EndpointCondition) => ({ condition, cause: null })
  if (device.status === 'revoked') return plain('revoked')
  if (device.status === 'pending') return plain('waiting')
  // Contact from before the approval says nothing about whether the computer is on now.
  if (age(device.lastSeenAt) > age(device.approvedAt)) return plain(age(device.approvedAt) <= STARTING_FOR_MS ? 'starting' : 'quiet')
  if (age(device.lastSeenAt) > QUIET_AFTER_MS) return plain('quiet')
  // Only a program that started after the report proves that access was granted: a device can still be sending records
  // it buffered earlier. A limit is over once any record is stored again. A tie keeps the warning.
  const proof = device.healthReason === 'full_disk_access' ? device.lastStartedAt : device.lastRecordAt
  if (device.healthReason && age(device.healthReportedAt) <= age(proof)) return { condition: 'no_records', cause: device.healthReason }
  if (age(device.lastRecordAt) <= QUIET_AFTER_MS) return plain('reporting')
  return plain(age(device.approvedAt) <= STARTING_FOR_MS ? 'starting' : 'no_records')
}
