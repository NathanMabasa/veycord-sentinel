import type { EventInput } from './data-model.js'
import { evaluateEvent } from './detections.js'
import { evaluateWebRuntimeEvent } from './web-runtime-detections.js'

export function evaluateIngestBatch(events: EventInput[]) {
  return events.map(event => evaluateWebRuntimeEvent(event) ?? { event, matches: evaluateEvent(event) })
}
