import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createServer as createHttpsServer } from 'node:https'
import { readFile } from 'node:fs/promises'
import { createGateway } from './gateway.js'
import { assertRuntimeEnvironment } from './runtime-environment.js'

async function main() {
  assertRuntimeEnvironment(process.env)
  const gateway = createGateway()
  const hostname = process.env.SENTINEL_HOST ?? '127.0.0.1'
  const port = Number(process.env.SENTINEL_PORT ?? '8787')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Server port is invalid')
  const tlsCertificatePath = process.env.SENTINEL_TLS_CERT_FILE
  const tlsPrivateKeyPath = process.env.SENTINEL_TLS_KEY_FILE
  if (Boolean(tlsCertificatePath) !== Boolean(tlsPrivateKeyPath)) throw new Error('TLS certificate and key must be configured together')
  if (!['127.0.0.1','::1','localhost'].includes(hostname) && process.env.SENTINEL_ALLOW_NETWORK_BIND !== 'true') throw new Error('Network binding requires explicit configuration')
  const app = new Hono()
  app.use('*',async(c,next)=>{await next();c.header('X-Content-Type-Options','nosniff');c.header('Referrer-Policy','no-referrer');c.header('X-Frame-Options','DENY');c.header('Cross-Origin-Opener-Policy','same-origin');c.header('Cross-Origin-Resource-Policy','same-origin');c.header('X-Robots-Tag','noindex, nofollow');c.header('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');c.header('Content-Security-Policy',"default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");if(tlsCertificatePath)c.header('Strict-Transport-Security','max-age=15552000')})
  app.all('/api',c=>gateway.fetch(c.req.raw))
  app.all('/api/*',c=>gateway.fetch(c.req.raw))
  app.use('*',serveStatic({root:'./dist'}))
  app.get('*',serveStatic({path:'./dist/index.html'}))
  app.onError((_error,c)=>c.json({error:{code:'INTERNAL_ERROR',message:'The request could not be completed'}},500))
  const listening = () => { process.stdout.write(`Veycord Sentinel is listening on ${tlsCertificatePath ? 'https' : 'http'}://${hostname}:${port}\n`) }
  const server = tlsCertificatePath && tlsPrivateKeyPath
    ? serve({fetch:app.fetch,hostname,port,createServer:createHttpsServer,serverOptions:{cert:await readFile(tlsCertificatePath),key:await readFile(tlsPrivateKeyPath)}},listening)
    : serve({fetch:app.fetch,hostname,port},listening)
  let stopping = false
  const stop = () => {
    if(stopping)return
    stopping=true
    server.close(()=>{void gateway.close().finally(()=>process.exit(0))})
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}
void main().catch(()=>{process.stderr.write('Server configuration or startup failed. Check server-only configuration; credentials are never printed.\n');process.exitCode=1})
