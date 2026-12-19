import { isIP } from 'node:net'
import type { DetectionMatch, EventInput } from './data-model.js'
import { ValidationError } from './private-validation.js'

const label = /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/
const routeTemplate = /^\/(?:[a-zA-Z0-9_.:-]+\/)*[a-zA-Z0-9_.:-]*$/
const webImages = new Set(['nginx', 'apache2', 'httpd', 'php-fpm', 'w3wp.exe', 'caddy'])

export function evaluateWebRuntimeEvent(input: EventInput): { event: EventInput; matches: DetectionMatch[] } | null {
  const values = input.attributes ?? {}
  const category = values.category
  const getLabel = (key: string) => {
    const value = values[key]
    if (typeof value !== 'string' || !label.test(value)) throw new ValidationError()
    return value
  }
  const getBoolean = (key: string) => {
    const value = values[key]
    if (typeof value !== 'boolean') throw new ValidationError()
    return value
  }

  let match: Omit<DetectionMatch, 'ruleVersion' | 'evidence'> | undefined
  let attributes: NonNullable<EventInput['attributes']>
  let name: string
  switch (category) {
    case 'web_process_start': {
      const parentImage = getLabel('parentImage')
      const processImage = getLabel('processImage')
      const baselineId = getLabel('baselineId')
      const approvedChild = getBoolean('approvedChild')
      attributes = { category, parentImage, processImage, baselineId, approvedChild }
      name = 'Web process start observed'
      if (webImages.has(parentImage.toLowerCase()) && !approvedChild) match = {
        ruleId: 'VC-WEB-001', name: 'Unexpected web server child process', severity: 'high', techniqueId: 'T1059',
        reason: 'The source reported a web server child process outside its approved baseline. Review the process lineage and maintenance activity.',
      }
      break
    }
    case 'application_secret_access': {
      const actor = getLabel('actor')
      const protectedResource = getLabel('protectedResource')
      const policyId = getLabel('policyId')
      const action = getLabel('action')
      const expectedActor = getBoolean('expectedActor')
      if (!['read', 'list', 'write'].includes(action)) throw new ValidationError()
      attributes = { category, actor, protectedResource, policyId, action, expectedActor }
      name = 'Protected resource access observed'
      if (!expectedActor) match = {
        ruleId: 'VC-WEB-002', name: 'Unexpected actor accessed a protected resource', severity: 'high', techniqueId: 'T1552',
        reason: 'The source reported access to a resource classified as secret-bearing by an unexpected actor. Verify the actor and the access policy.',
      }
      break
    }
    case 'development_listener': {
      const service = getLabel('service')
      const policyId = getLabel('policyId')
      const address = values.address
      const port = values.port
      const localOnly = getBoolean('localOnly')
      if (typeof address !== 'string' || !isIP(address) || typeof port !== 'number' ||
          !Number.isInteger(port) || port < 1 || port > 65535) throw new ValidationError()
      const loopback = address === '::1' || /^127\./.test(address) || /^::ffff:127\./i.test(address)
      attributes = { category, service, policyId, address, port, localOnly }
      name = 'Development listener observed'
      if (localOnly && !loopback) match = {
        ruleId: 'VC-WEB-003', name: 'Development listener bound outside loopback', severity: 'medium', techniqueId: 'Exposure policy',
        reason: 'A development service bound to a non-loopback address against its local-only policy. Verify reachability with inventory and firewall evidence.',
      }
      break
    }
    case 'administrative_api_audit': {
      const actor = getLabel('actor')
      const service = getLabel('service')
      const action = getLabel('action')
      const policyId = getLabel('policyId')
      const result = getLabel('result')
      const template = values.routeTemplate
      const deniedCount = values.deniedCount
      const expectedAction = getBoolean('expectedAction')
      if (typeof template !== 'string' || template.length > 160 || !routeTemplate.test(template) ||
          !['allowed', 'denied'].includes(result) || typeof deniedCount !== 'number' || !Number.isSafeInteger(deniedCount) ||
          deniedCount < 0 || deniedCount > 100_000) throw new ValidationError()
      attributes = { category, actor, service, action, policyId, result, routeTemplate: template, deniedCount, expectedAction }
      name = 'Administrative API action observed'
      if ((result === 'allowed' && !expectedAction) || (result === 'denied' && deniedCount >= 5)) match = {
        ruleId: 'VC-WEB-004', name: 'Unusual administrative API activity', severity: 'medium', techniqueId: 'Administrative policy',
        reason: 'The source reported an unexpected privileged action or at least five denied attempts in its aggregate. Review actor, route template and change history.',
      }
      break
    }
    default:
      return null
  }
  return {
    event: { eventId: input.eventId, event: name, source: input.source, host: input.host, timestamp: input.timestamp,
      severity: input.severity, attributes },
    matches: match ? [{ ...match, ruleVersion: '1.0.0', evidence: Object.entries(attributes).filter(([key]) => key !== 'category')
      .map(([key, value]) => `${key}: ${value}`) }] : [],
  }
}
