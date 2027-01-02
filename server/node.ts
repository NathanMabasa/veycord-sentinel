import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createServer as createHttpsServer } from 'node:https'
import { readFile } from 'node:fs/promises'
import { createGateway } from './gateway.js'
import { isApplicationPage, securityHeaders } from './node-headers.js'
import { reportTrouble } from './uptime/schedule.js'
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
  app.use('*',securityHeaders({hsts:Boolean(tlsCertificatePath)}))
  app.all('/api',c=>gateway.fetch(c.req.raw))
  app.all('/api/*',c=>gateway.fetch(c.req.raw))
  app.use('*',serveStatic({root:'./dist'}))
  // A missing script must not be answered with the page: the browser would try to run HTML after an update.
  app.get('/assets/*',c=>c.text('Not found',404))
  const page=serveStatic({path:'./dist/index.html'})
  app.get('*',async(c,next)=>{
    const response=await page(c,next)
    return response&&!isApplicationPage(c.req.path)?new Response(response.body,{status:404,headers:response.headers}):response
  })
  app.onError((_error,c)=>{reportTrouble('server.request_failed');return c.json({error:{code:'INTERNAL_ERROR',message:'The request could not be completed'}},500)})
  const listening = () => { process.stdout.write(`Veycord Sentinel is listening on ${tlsCertificatePath ? 'https' : 'http'}://${hostname}:${port}\n`) }
  const server = tlsCertificatePath && tlsPrivateKeyPath
    ? serve({fetch:app.fetch,hostname,port,createServer:createHttpsServer,serverOptions:{cert:await readFile(tlsCertificatePath),key:await readFile(tlsPrivateKeyPath)}},listening)
    : serve({fetch:app.fetch,hostname,port},listening)
  let stopping = false
  const stop = () => {
    if(stopping)return
    stopping=true
    gateway.prepareToClose()
    server.close(()=>{void gateway.close().finally(()=>process.exit(0))})
    // Whatever stops this process usually waits ten seconds before killing it. Closing first keeps the database tidy.
    if('closeIdleConnections' in server)server.closeIdleConnections()
    setTimeout(()=>{if('closeAllConnections' in server)server.closeAllConnections()},4_000).unref()
    setTimeout(()=>process.exit(0),9_000).unref()
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}
void main().catch(()=>{process.stderr.write('Server configuration or startup failed. Check server-only configuration; credentials are never printed.\n');process.exitCode=1})
