import { serve } from '@hono/node-server'
import { ownAddresses } from './uptime/address.js'
import { createChecker } from './uptime/checker.js'
import { assertCheckerEnvironment, createCheckerApp } from './uptime/service.js'

try {
  assertCheckerEnvironment(process.env)
  const check = createChecker(ownAddresses(process.env.SENTINEL_UPTIME_BLOCKED_ADDRESSES))
  // In production this listens inside its own container network, and Compose publishes it on the server's loopback address only.
  const hostname = process.env.SENTINEL_UPTIME_HOST ?? '127.0.0.1'
  const server = serve({ fetch: createCheckerApp(check).fetch, hostname, port: 8790 }, () => { process.stdout.write('Veycord uptime checker is ready\n') })
  const stop = () => { server.close(() => process.exit(0)) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  process.stderr.write(`Uptime checker did not start. ${error instanceof Error ? error.message : ''}\n`)
  process.exitCode = 1
}
