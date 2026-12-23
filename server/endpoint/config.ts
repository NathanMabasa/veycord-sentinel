import { TRUSTED_IP_HEADERS, type TrustedIpHeader } from '../identity/request-budget.js'
import { assertRuntimeEnvironment } from '../runtime-environment.js'

const LOOPBACK = ['127.0.0.1', '::1', 'localhost']
/** Everything the web application can use to read data. The receiver faces the internet, so it must hold none of it. */
const APPLICATION_SECRETS = ['DATABASE_URL', 'SENTINEL_API_TOKEN', 'SENTINEL_AUTH_SECRET', 'SENTINEL_AUTH_DATABASE_URL', 'SENTINEL_CLOUDFLARE_EMAIL_TOKEN', 'SENTINEL_TURNSTILE_SECRET', 'SENTINEL_ENDPOINT_DB_PASSWORD']

export type EndpointConfig = {
  connectionString: string; allowLocalInsecure: boolean; hostname: string; port: number
  tls: { certificatePath: string; keyPath: string } | null; trustedIpHeader: TrustedIpHeader | null
}
export function endpointConfig(env: Record<string, string | undefined>): EndpointConfig {
  assertRuntimeEnvironment(env)
  for (const name of APPLICATION_SECRETS) if (env[name]) throw new Error(`${name} must not be given to the endpoint receiver`)
  const connectionString = env.SENTINEL_ENDPOINT_DATABASE_URL
  if (!connectionString) throw new Error('SENTINEL_ENDPOINT_DATABASE_URL is required')
  const hostname = env.SENTINEL_ENDPOINT_HOST || '127.0.0.1'
  const port = Number(env.SENTINEL_ENDPOINT_PORT || '8788')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SENTINEL_ENDPOINT_PORT is invalid')
  const certificatePath = env.SENTINEL_TLS_CERT_FILE, keyPath = env.SENTINEL_TLS_KEY_FILE
  const tls = certificatePath && keyPath ? { certificatePath, keyPath } : null
  const loopback = LOOPBACK.includes(hostname)
  if (!loopback && (env.SENTINEL_ENDPOINT_ALLOW_NETWORK_BIND !== 'true' || !tls)) throw new Error('A network listener needs SENTINEL_ENDPOINT_ALLOW_NETWORK_BIND=true and a TLS certificate')
  const header = env.SENTINEL_TRUSTED_IP_HEADER || null
  const trustedIpHeader = header === null ? null : TRUSTED_IP_HEADERS.find(name => name === header)
  // A caller that reaches this process directly could forge the header, so it is trusted only behind a local proxy.
  if (trustedIpHeader === undefined || (trustedIpHeader && !loopback)) throw new Error('SENTINEL_TRUSTED_IP_HEADER is not usable with this listener')
  return { connectionString, allowLocalInsecure: env.SENTINEL_ALLOW_LOCAL_DATABASE === 'true', hostname, port, tls, trustedIpHeader }
}
