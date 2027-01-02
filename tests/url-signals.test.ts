import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectUrl } from '../src/features/workspace/url-signals.js'

const titles = (url: string) => inspectUrl(url).signals.map(signal => signal.title)

test('the address checker says where a link really goes', () => {
  const trick = inspectUrl('http://bank.example@203.0.113.9/verify')
  assert.equal(trick.host, '203.0.113.9')
  assert.deepEqual(trick.signals.map(signal => signal.title), ['Made to look like another site', 'Numbers instead of a name', 'Not encrypted'])
  assert.match(trick.signals[0].detail, /goes to 203\.0\.113\.9/)
  assert.deepEqual(titles('https://xn--pypal-4ve.example/'), ['Letters that can look like others'])
  assert.deepEqual(titles('https://shop.example/?next=https://evil.example&reset_token=abc'), ['May contain a secret', 'May send you on'])
  for (const end of ['#access_token=abc', '?apiKey=1', '?session_id=1', '?password=x']) assert.deepEqual(titles(`https://shop.example/${end}`), ['May contain a secret'], end)
  for (const end of ['?redirect_uri=https://evil.example', '?returnUrl=/x']) assert.deepEqual(titles(`https://shop.example/${end}`), ['May send you on'], end)
  for (const end of ['?author=jane', '?keyboard=1', '#top']) assert.deepEqual(titles(`https://shop.example/${end}`), ['Nothing stands out'], end)
  assert.doesNotMatch(JSON.stringify(inspectUrl('https://shop.example/?reset_token=abc')), /abc/)
  assert.deepEqual(titles('https://a.b.c.d.e.example:8443/'), ['A very long name', 'An unusual door'])
})

test('a private address is recognised, and a public name that starts like one is not', () => {
  for (const url of ['https://10.0.0.5/', 'https://192.168.1.1/', 'https://172.20.0.1/', 'https://printer.local/', 'https://[::1]/', 'https://[fd00::1]/', 'https://localhost/']) assert.ok(titles(url).includes('Not on the internet'), url)
  for (const url of ['https://fcbarcelona.example/', 'https://fdic.example/', 'https://www.example.com/']) assert.deepEqual(titles(url), ['Nothing stands out'], url)
})

test('only web addresses are accepted', () => {
  for (const url of ['', 'example.com', 'javascript:alert(1)', 'file:///etc/passwd', `https://example.com/${'a'.repeat(2048)}`]) assert.throws(() => inspectUrl(url), Error, url.slice(0, 30))
})
