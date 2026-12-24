import assert from 'node:assert/strict'
import test from 'node:test'
import { HeavyReads } from '../server/storage/heavy-reads.js'

const busy = () => new Error('busy')
const pause = () => new Promise<void>(resolve => setImmediate(resolve))
function job() {
  let finish = () => {}
  const done = new Promise<void>(resolve => { finish = resolve })
  return { done, finish }
}

test('one workspace cannot take every database connection with searches', async () => {
  const gate = new HeavyReads({ total: 3, perWorkspace: 2, waiting: 10, waitMs: 1000 })
  const started: string[] = [], jobs = Array.from({ length: 5 }, job)
  const start = (index: number, workspace: string) => gate.run(workspace, async () => { started.push(`${workspace}${index}`); await jobs[index].done }, busy)
  const running = [start(0, 'a'), start(1, 'a'), start(2, 'a'), start(3, 'b'), start(4, 'c')]
  await pause()
  assert.deepEqual(started, ['a0', 'a1', 'b3'], 'the third search of a waits, b still gets in, c waits for a free place')
  jobs[3].finish(); await pause()
  assert.deepEqual(started.slice(3), ['c4'], 'a is still at its own limit, so c goes first')
  jobs[0].finish(); await pause()
  assert.deepEqual(started.slice(4), ['a2'])
  for (const item of jobs) item.finish()
  await Promise.all(running)
})

test('waiting for a search ends, a full queue refuses, and a failed search gives its place back', async () => {
  const gate = new HeavyReads({ total: 1, perWorkspace: 1, waiting: 1, waitMs: 20 })
  const first = job(), running = gate.run('a', () => first.done, busy)
  const waiting = assert.rejects(gate.run('b', async () => {}, busy), /busy/)
  await assert.rejects(gate.run('c', async () => {}, busy), /busy/)
  await waiting
  first.finish(); await running
  await assert.rejects(gate.run('a', async () => { throw new Error('broken') }, busy), /broken/)
  assert.equal(await gate.run('a', async () => 'free again', busy), 'free again')
})

test('one workspace cannot fill the queue and leave the others without a place', async () => {
  const gate = new HeavyReads({ total: 1, perWorkspace: 1, waiting: 8, waitMs: 1000 })
  const first = job(), running = gate.run('a', () => first.done, busy)
  const queued = [gate.run('a', async () => 1, busy), gate.run('a', async () => 2, busy)]
  await assert.rejects(gate.run('a', async () => 3, busy), /busy/)
  const other = gate.run('b', async () => 4, busy)
  first.finish()
  assert.deepEqual(await Promise.all([running, ...queued, other]), [undefined, 1, 2, 4])
})
