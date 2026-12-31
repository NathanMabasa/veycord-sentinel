import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { test } from 'node:test';
import { Hono } from 'hono';
import { EMAIL_LOGO_PATH } from '../server/identity/email-layout.js';
import { isApplicationPage, securityHeaders } from '../server/node-headers.js';

function app(hsts: boolean) {
  const hono = new Hono();
  hono.use('*', securityHeaders({ hsts }));
  hono.get('/account', (c) => c.html('<!doctype html><title>shell</title>'));
  hono.get('/assets/index-abc123.js', (c) => c.body('export{}', 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=31536000, immutable' }));
  hono.get('/assets/plain.css', (c) => c.body('body{}', 200, { 'Content-Type': 'text/css; charset=utf-8' }));
  return hono;
}

test('node server sets isolation and framing headers on every response and HSTS only with TLS', async () => {
  for (const path of ['/account', '/assets/index-abc123.js', '/assets/plain.css', '/missing']) {
    const response = await app(false).request(path);
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(response.headers.get('strict-transport-security'), null);
  }
  assert.equal((await app(true).request('/account')).headers.get('strict-transport-security'), 'max-age=15552000');
});

test('the HTML shell is never stored while hashed static assets keep their caching', async () => {
  assert.equal((await app(false).request('/account')).headers.get('cache-control'), 'no-store');
  assert.equal((await app(false).request('/assets/index-abc123.js')).headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal((await app(false).request('/assets/plain.css')).headers.get('cache-control'), null);
});

test('only the email logo can be embedded by webmail, and it exists', async () => {
  assert.equal((await app(false).request(EMAIL_LOGO_PATH)).headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal((await app(false).request('/brand/veycord-wordmark-v2.png')).headers.get('cross-origin-resource-policy'), 'same-origin');
  const logo = await stat(new URL(`../public${EMAIL_LOGO_PATH}`, import.meta.url));
  assert.ok(logo.size < 60_000);
});

test('only addresses with a page are answered as found', () => {
  for (const path of ['/', '/account', '/account/', '/workspace', '/login', '/signup', '/sign-up', '/register']) assert.equal(isApplicationPage(path), true, path);
  for (const path of ['/nope', '/account/extra', '/signup/extra', '/registered', '/workspace.html', '/.env', '//evil.example', '/wp-admin']) assert.equal(isApplicationPage(path), false, path);
});
