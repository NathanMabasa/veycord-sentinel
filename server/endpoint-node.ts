import { readFile } from 'node:fs/promises'
import { createServer as createHttpsServer } from 'node:https'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { endpointConfig } from './endpoint/config.js'
import { createEndpointReceiver } from './endpoint/receiver.js'
import { PostgresEndpointStore } from './endpoint/store.js'
import { clientNetworks } from './identity/request-budget.js'

async function main() {
  const config = endpointConfig(process.env)
  const store = new PostgresEndpointStore(config)
  let lastAlert = 0
  const app = createEndpointReceiver(store, {
    clientNetworks: c => {
      if (config.trustedIpHeader) return clientNetworks(c.req.header(config.trustedIpHeader) ?? null)
      const networks = clientNetworks(getConnInfo(c).remote.address ?? null)
      // Loopback means a local proxy whose real clients are unknown; one shared bucket would let one lock out the rest.
      return networks && /^(127\.|0:0:0:0:)/.test(networks[0]) ? null : networks
    },
    onUnavailable: () => {
      if (Date.now() - lastAlert < 60_000) return
      lastAlert = Date.now()
      process.stderr.write(`${JSON.stringify({ level: 'alert', event: 'endpoint_receiver.unavailable', at: new Date().toISOString() })}\n`)
    },
  })
  const listening = () => { process.stdout.write(`Veycord endpoint receiver is listening on ${config.tls ? 'https' : 'http'}://${config.hostname}:${config.port}\n`) }
  const { hostname, port, tls } = config
  const server = tls
    ? serve({ fetch: app.fetch, hostname, port, createServer: createHttpsServer, serverOptions: { cert: await readFile(tls.certificatePath), key: await readFile(tls.keyPath) } }, listening)
    : serve({ fetch: app.fetch, hostname, port }, listening)
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    server.close(() => { void store.close().finally(() => process.exit(0)) })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
void main().catch((error: unknown) => {
  // Configuration messages name a setting, never its value; anything else is suppressed.
  const detail = error instanceof Error && /^(SENTINEL_|DATABASE_URL|A network listener|Administrative|TLS )/.test(error.message) ? error.message : 'Check the endpoint receiver configuration.'
  process.stderr.write(`Endpoint receiver did not start. ${detail}\n`)
  process.exitCode = 1
})
