import assert from 'node:assert/strict'
import { test } from 'node:test'
import worker from '../dist/server/index.js'

const request = (path, init) => worker.fetch(new Request(`https://sentinel.example${path}`, init))

test('public API returns synthetic data and filters real responses', async () => {
  const health = await request('/api/v1/health')
  assert.equal(health.status, 200)
  assert.equal((await health.json()).mode, 'synthetic-demo')
  const events = await request('/api/v1/events?q=PowerShell&limit=1')
  const payload = await events.json()
  assert.equal(payload.data.length, 1)
  assert.match(payload.data[0].event, /PowerShell/)
  assert.equal((await request('/api/v1/events?limit=1000')).status, 400)
})

test('private API is absent and public writes are rejected', async () => {
  assert.equal((await request('/api/private/v1/health')).status, 404)
  assert.equal((await request('/api/private/v1/events', { method: 'POST', body: '{}' })).status, 404)
  assert.equal((await request('/api/v1/events', { method: 'POST', body: '{}' })).status, 405)
})

test('SPA deep links and hashed assets have correct types and caching', async () => {
  const page = await request('/demo?view=events')
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/)
  assert.equal(page.headers.get('cache-control'), 'no-cache')
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow', 'the demo dashboard stays out of search results')
  assert.equal((await request('/')).headers.get('x-robots-tag'), null, 'the marketing site stays searchable')
  const html = await page.text()
  const script = html.match(/src="(\/assets\/[^" ]+\.js)"/)[1]
  const asset = await request(script)
  assert.equal(asset.status, 200)
  assert.match(asset.headers.get('content-type'), /javascript/)
  assert.match(asset.headers.get('cache-control'), /immutable/)
  assert.equal((await request('/assets/missing.js')).status, 404)
})

test('every listed page is complete without scripts and describes itself', async () => {
  const sitemap = await request('/sitemap.xml')
  assert.match(sitemap.headers.get('content-type'), /xml/)
  assert.match(await (await request('/robots.txt')).text(), /^Sitemap: https:\/\/veycordsentinel\.com\/sitemap\.xml$/m)
  const routes = [...(await sitemap.text()).matchAll(/<loc>https:\/\/veycordsentinel\.com([^<]*)<\/loc>/g)].map(match => match[1])
  assert.ok(routes.length > 15)
  assert.ok(!routes.some(route => /demo|account|workspace/.test(route)), 'nothing private or invented is offered to search engines')
  const titles = new Set(), descriptions = new Set()
  for (const route of routes) {
    const response = await request(route)
    assert.equal(response.status, 200, route)
    const html = await response.text()
    const title = html.match(/<title>([^<]+)<\/title>/)[1], description = html.match(/<meta name="description" content="([^"]+)"/)[1]
    titles.add(title); descriptions.add(description)
    assert.ok(description.length >= 50 && description.length <= 175, `${route} description is ${description.length} characters`)
    assert.equal(html.match(/<title>/g).length, 1, route)
    assert.equal(html.match(/<h1[ >]/g).length, 1, `${route} has one main heading`)
    assert.ok(html.includes(`<link rel="canonical" href="https://veycordsentinel.com${route}" />`), route)
    assert.doesNotMatch(html, /noindex|startup-screen/, route)
    for (const [, data] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) assert.equal(JSON.parse(data)['@context'], 'https://schema.org')
    for (const [, link] of html.matchAll(/ href="(\/[^"#?]*)/g)) assert.equal((await request(link)).status, 200, `${route} links to ${link}`)
  }
  assert.equal(titles.size, routes.length, 'titles are unique')
  assert.equal(descriptions.size, routes.length, 'descriptions are unique')
})

test('an address that does not exist says so', async () => {
  for (const path of ['/workspace', '/no-such-page', '/blog/no-such-note', '/wp-login.php', '/.env', '/index.html', '/product.html']) {
    const response = await request(path)
    assert.equal(response.status, 404, path)
    const html = await response.text()
    assert.match(html, /That page isn’t here\./)
    assert.match(html, /<meta name="robots" content="noindex" \/>/)
  }
})

test('security policy covers pages, assets and API errors; no inline script allowance', async () => {
  for (const path of ['/', '/integrations', '/docs/api', '/workspace', '/api/private/v1/events', '/assets/missing.js']) {
    const response = await request(path)
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=15552000')
    assert.match(response.headers.get('content-security-policy'), /script-src 'self';/)
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self';/)
  }
})

test('plugin ZIP download has a safe content contract', async () => {
  const response = await request('/downloads/veycord-sentinel-wordpress-1.2.0.zip')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /application\/zip/)
  assert.match(response.headers.get('content-disposition'), /attachment/)
  assert.equal((await response.arrayBuffer()).byteLength > 0, true)
  for (const version of ['1.0.0', '1.1.0']) {
    const old = await request(`/downloads/veycord-sentinel-wordpress-${version}.zip`)
    assert.deepEqual([old.status, old.headers.get('location')], [301, '/downloads/veycord-sentinel-wordpress-1.2.0.zip'], `links to ${version} still work`)
  }
})

test('HEAD, unsupported page methods and oversized URLs are bounded', async () => {
  const head = await request('/integrations', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal((await request('/integrations', { method: 'POST' })).status, 405)
  assert.equal((await request('/' + 'a'.repeat(4100))).status, 414)
  assert.equal((await request('/demo', { method: 'POST' })).status, 405)
  assert.equal((await request('/api/v1/events?q=' + 'a'.repeat(4100))).status, 414)
})

test('crawler policy, RFC 9116 security contact and isolation headers are published', async () => {
  const robots = await request('/robots.txt')
  assert.equal(robots.status, 200)
  assert.match(robots.headers.get('content-type'), /^text\/plain/)
  assert.match(await robots.text(), /Disallow: \/api\//)
  const security = await request('/.well-known/security.txt')
  assert.equal(security.status, 200)
  const body = await security.text()
  assert.match(body, /^Contact: https:\/\//m)
  const expires = Date.parse(body.match(/^Expires: (\S+)$/m)[1])
  assert.ok(expires > Date.now() && expires - Date.now() < 366 * 24 * 60 * 60 * 1000, 'expiry is in the future and under a year away')
  assert.equal(security.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(security.headers.get('cross-origin-resource-policy'), 'same-origin')
})

test('a trailing slash and a retired article lead to the page, never to another website', async () => {
  const slash = await request('/product/')
  assert.equal(slash.status, 301)
  assert.equal(slash.headers.get('location'), '/product')
  assert.equal((await request('/blog/what-an-experimental-detection-means')).headers.get('location'), '/blog/security-events-without-the-jargon')
  assert.equal((await request('//example.org/')).status, 404)
})

test('search engines and AI assistants get the same facts as readers', async () => {
  const data = async path => JSON.parse((await (await request(path)).text()).match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph']
  const home = await data('/')
  assert.deepEqual(home.map(item => item['@type']), ['Organization', 'WebSite', 'SoftwareApplication'])
  const product = await data('/product'), visible = (await (await request('/product')).text()).split('<body')[1]
  assert.ok(!visible.includes('application/ld+json'), 'the page body holds only what readers see')
  const answers = product.find(item => item['@type'] === 'FAQPage').mainEntity
  assert.ok(answers.length >= 5)
  for (const item of answers) assert.ok(visible.includes(item.name) && visible.includes(item.acceptedAnswer.text), `${item.name} is shown on the page`)
  const article = await data('/blog/stopping-attackers-from-tricking-our-ai')
  assert.deepEqual(article.find(item => item['@type'] === 'BreadcrumbList').itemListElement.map(item => item.item), ['', '/blog', '/blog/stopping-attackers-from-tricking-our-ai'].map((path, index) => `https://veycordsentinel.com${index ? path : '/'}`))
  const guide = await request('/llms.txt')
  assert.match(guide.headers.get('content-type'), /text\/plain/)
  const text = await guide.text()
  assert.match(text, /^# Veycord Sentinel\n/); assert.doesNotMatch(text, /demo\)|\/account/)
  for (const [, link] of text.matchAll(/\]\(https:\/\/veycordsentinel\.com([^)]*)\)/g)) assert.equal((await request(link)).status, 200, link)
})

test('nothing private is published', async () => {
  for (const path of ['/.git/config', '/.git/HEAD', '/.env.local', '/.env.runtime', '/package.json', '/_headers', '/_redirects', '/manifest.json', '/server/public-worker.ts', '/assets/', '/docs/legal/TERMS.md', '/docs/brain/README.md', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f.env', '//evil.example', '/admin', '/metrics']) {
    const response = await request(path)
    assert.ok([400, 404].includes(response.status), `${path} answered ${response.status}`)
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'PROPFIND']) assert.equal((await request('/', { method })).status, 405, method)
  const page = await request('/?q=<script>alert(1)</script>')
  assert.doesNotMatch(await page.text(), /alert\(1\)/)
  for (const [header, value] of [['content-security-policy', /frame-ancestors 'none'/], ['x-content-type-options', /nosniff/], ['strict-transport-security', /max-age=/], ['x-frame-options', /DENY/]]) assert.match(page.headers.get(header), value)
  for (const path of ['/', '/product', '/docs']) {
    const html = await (await request(path)).text()
    for (const script of html.matchAll(/<script(?![^>]*application\/ld\+json)([^>]*)>/g)) assert.match(script[1], / src="\/assets\//, 'only our own scripts')
    assert.doesNotMatch(html, /sourceMappingURL|sk-[A-Za-z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY|102\.201\./)
  }
})
