import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BodyInterruptedError, readBoundedJson } from '../server/receiver-guard.js'

test('a sender that disconnects halfway is told apart from a failure of ours', async () => {
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"a":')); controller.error(new Error('socket closed')) } })
  const request = new Request('https://receiver.example', { method: 'POST', body, duplex: 'half' } as RequestInit)
  await assert.rejects(readBoundedJson(request, 1000, 1000), BodyInterruptedError)
})
