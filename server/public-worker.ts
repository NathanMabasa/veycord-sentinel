import app from './app.js'
import assets from 'virtual:sentinel-public-assets'

const securityHeaders = {
  'Strict-Transport-Security': 'max-age=15552000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
}

// Same addresses as the _redirects file, which only static hosting reads.
const moved: Record<string, string> = {
  '/blog/what-an-experimental-detection-means': '/blog/security-events-without-the-jargon',
  '/downloads/veycord-sentinel-wordpress-1.0.0.zip': '/downloads/veycord-sentinel-wordpress-1.2.0.zip',
  '/downloads/veycord-sentinel-wordpress-1.1.0.zip': '/downloads/veycord-sentinel-wordpress-1.2.0.zip',
}
const decode = (base64: string) => Uint8Array.from(atob(base64), character => character.charCodeAt(0))

// Public website and synthetic fixture API only: deliberately no private gateway, PostgreSQL or env bindings.
export default {
  async fetch(request: Request): Promise<Response> {
    let response: Response
    const path = new URL(request.url).pathname
    if (request.url.length > 4096) {
      response = Response.json({ error: { code: 'URI_TOO_LONG', message: 'Request URL is too long' } }, { status: 414 })
    } else if (path === '/api' || path.startsWith('/api/')) {
      response = await app.fetch(request)
    } else if (!['GET', 'HEAD'].includes(request.method)) {
      response = new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
    } else {
      // Every page is its own file, so an unknown address is a real 404 and not the home page with a 200.
      const asset = path === '/' ? assets['/index.html'] : path.endsWith('.html') ? undefined : assets[path] ?? assets[`${path}.html`]
      const target = moved[path] ?? (path.length > 1 && path.endsWith('/') && assets[`${path.slice(0, -1)}.html`] ? path.slice(0, -1) : undefined)
      if (target) {
        response = new Response(null, { status: 301, headers: { Location: target, 'Cache-Control': 'no-cache' } })
      } else if (!asset) {
        const page = path.startsWith('/assets/') ? undefined : assets['/404.html']
        response = new Response(page ? decode(page.base64) : 'Not found', { status: 404, headers: { 'Content-Type': page?.contentType ?? 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' } })
      } else {
        const body = decode(asset.base64)
        const download = /^\/downloads\/(veycord-sentinel-wordpress-\d+\.\d+\.\d+\.zip)$/.exec(path)?.[1]
        response = new Response(body, { headers: {
          'Content-Type': asset.contentType,
          ...(download ? { 'Content-Disposition': `attachment; filename="${download}"` } : {}),
          'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        } })
      }
    }
    const headers = new Headers(response.headers)
    for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value)
    // Blocking these in robots.txt instead would stop crawlers from ever seeing this header.
    if (/^\/(?:demo|api)(?:\/|$)/i.test(path)) headers.set('X-Robots-Tag', 'noindex, nofollow')
    if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store')
    return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers })
  },
}
