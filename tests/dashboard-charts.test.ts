import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceHealth } from '../server/data-model.js'
import { busiestApps, findingsByDay } from '../src/features/workspace/overview/series.js'

const now = new Date(2026, 10, 18, 14, 20).getTime()
const at = (daysBack: number, hour: number, severity: 'high' | 'medium' | 'low', count = 1) => ({ timestamp: new Date(2026, 10, 18 - daysBack, hour).toISOString(), severity, count })
const app = (source: string, eventsLast24Hours: number, credentialStatus: SourceHealth['credentialStatus'] = 'active') => ({ source, eventsLast24Hours, credentialStatus }) as SourceHealth

test('findings land on the reader\'s own day, and older ones are left out', () => {
  const days = findingsByDay([at(0, 0, 'high'), at(1, 23, 'low', 2), at(1, 1, 'low'), at(6, 0, 'medium'), at(7, 23, 'high')], now)
  assert.deepEqual(days.map(day => [day.high, day.medium, day.low]), [[0, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 3], [1, 0, 0]])
})

test('apps that went quiet keep a place beside the busiest ones', () => {
  const busy = ['b', 'd', 'c', 'e', 'f', 'a'].map((source, index) => ({ source, count: 60 - index }))
  assert.deepEqual(busiestApps(busy, [app('silent', 0), app('old', 0, 'revoked'), app('b', 60)]).map(item => item.source), ['b', 'd', 'c', 'e', 'silent'])
  const quiet = ['u', 'v', 'w', 'x', 'y', 'z'].map(source => app(source, 0, 'expired'))
  assert.deepEqual(busiestApps(busy.slice(0, 1), quiet).map(item => [item.source, item.ended]), [['b', false], ['u', true], ['v', true], ['w', true], ['x', true]])
})

test('an app that only delivered old events is neither busy nor quiet', () => {
  assert.deepEqual(busiestApps([], [app('importer', 500)]), [])
})
