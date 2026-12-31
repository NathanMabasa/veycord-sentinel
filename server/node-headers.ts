import type { MiddlewareHandler } from 'hono'
import { EMAIL_LOGO_PATH } from './identity/email-layout.js'

const CONTENT_SECURITY_POLICY="default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

export function securityHeaders(options:{hsts:boolean}):MiddlewareHandler{
  return async(c,next)=>{
    await next()
    c.header('X-Content-Type-Options','nosniff');c.header('Referrer-Policy','no-referrer');c.header('X-Frame-Options','DENY');c.header('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');c.header('Content-Security-Policy',CONTENT_SECURITY_POLICY)
    c.header('Cross-Origin-Opener-Policy','same-origin');c.header('Cross-Origin-Resource-Policy',c.req.path===EMAIL_LOGO_PATH?'cross-origin':'same-origin');c.header('X-Robots-Tag','noindex, nofollow')
    // The SPA shell is served for signed-in pages, so a shared or back-forward cache must not keep a copy; hashed assets keep their caching.
    if(/^text\/html\b/i.test(c.res.headers.get('Content-Type')??''))c.header('Cache-Control','no-store')
    if(options.hsts)c.header('Strict-Transport-Security','max-age=15552000')
  }
}

/** The addresses src/App.tsx has a page for. Anything else shows its "not found" page and must say so in the status. */
export const isApplicationPage=(path:string)=>/^\/(?:login|signup|sign-up|register|account|workspace)?\/?$/.test(path)
