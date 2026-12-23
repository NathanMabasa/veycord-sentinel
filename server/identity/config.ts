import type { PoolConfig } from 'pg'
import { assertDatabaseUrlParameters } from '../database-url-policy.js'
import { TRUSTED_IP_HEADERS, type TrustedIpHeader } from './request-budget.js'

export type IdentityConfig = {
  origin: string; secret: string; database: string; local: boolean; workspaceId: string
  email: { accountId: string; token: string; from: string } | null
  turnstile: { siteKey: string; secret: string } | null
  trustedIpHeader: TrustedIpHeader | null
  openSignup: { dailyLimit: number } | null
  installationOwnerId?: string
}
export function identityConfig(env: Record<string, string | undefined>): IdentityConfig | null {
  if (env.SENTINEL_AUTH_ENABLED === undefined || env.SENTINEL_AUTH_ENABLED === 'false') return null
  if (env.SENTINEL_AUTH_ENABLED !== 'true') throw new Error('Identity enablement is invalid')
  try {
    const url = new URL(env.SENTINEL_AUTH_ORIGIN ?? '')
    const localOrigin = env.SENTINEL_AUTH_ALLOW_LOCAL === 'true'
    // The application and identity database may use explicit loopback-only
    // plaintext independently of whether localhost HTTP origins are allowed.
    const localDatabase = env.SENTINEL_ALLOW_LOCAL_DATABASE === 'true'
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && localOrigin && loopback))) throw new Error()
    const secret = env.SENTINEL_AUTH_SECRET ?? ''
    const database = env.SENTINEL_AUTH_DATABASE_URL ?? ''
    const workspaceId = env.SENTINEL_WORKSPACE_ID ?? ''
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(secret) || !database || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(workspaceId) || secret === env.SENTINEL_API_TOKEN) throw new Error()
    identityPoolOptions(database, localDatabase)
    const emailValues=[env.SENTINEL_CLOUDFLARE_ACCOUNT_ID,env.SENTINEL_CLOUDFLARE_EMAIL_TOKEN,env.SENTINEL_EMAIL_FROM]
    const email=emailValues.every(value=>value===undefined)?null:(()=>{
      const [accountId,token,from]=emailValues
      if(!accountId||!token||!from||!/^[a-f0-9]{32}$/i.test(accountId)||token.length<20||token.length>512||/[\s\r\n]/.test(token)||from.length>254||/[\r\n]/.test(from)||!/^\S+@\S+\.\S+$/.test(from)||!from.toLowerCase().endsWith('@veycordsentinel.com'))throw new Error()
      return {accountId,token,from}
    })()
    const turnstileValues=[env.SENTINEL_TURNSTILE_SITE_KEY,env.SENTINEL_TURNSTILE_SECRET]
    const turnstile=turnstileValues.every(value=>value===undefined)?null:(()=>{
      const [siteKey,turnstileSecret]=turnstileValues
      if(!siteKey||!turnstileSecret||siteKey.length<20||siteKey.length>128||turnstileSecret.length<20||turnstileSecret.length>128||!/^[A-Za-z0-9_-]+$/.test(siteKey)||!/^[A-Za-z0-9_-]+$/.test(turnstileSecret))throw new Error()
      return {siteKey,secret:turnstileSecret}
    })()
    const headerSetting=env.SENTINEL_TRUSTED_IP_HEADER
    const trustedIpHeader=headerSetting===undefined||headerSetting===''?null:TRUSTED_IP_HEADERS.find(header=>header===headerSetting)
    // A client that can reach the origin directly could forge the header, so trust needs a loopback-only listener.
    if(trustedIpHeader===undefined||(trustedIpHeader&&env.SENTINEL_ALLOW_NETWORK_BIND==='true'))throw new Error()
    // Empty means unset, so Compose `${VAR:-}` defaults behave like an absent variable.
    const openSetting=env.SENTINEL_OPEN_SIGNUP||undefined,limitSetting=env.SENTINEL_OPEN_SIGNUP_DAILY_LIMIT||undefined
    if(openSetting!==undefined&&openSetting!=='true'&&openSetting!=='false')throw new Error()
    const open=openSetting==='true'
    // Self-service accounts are only safe with a confirmed email address and a server-checked bot challenge.
    if(open&&(!email||!turnstile))throw new Error()
    if(!open&&limitSetting!==undefined)throw new Error()
    if(limitSetting!==undefined&&!/^[1-9][0-9]{0,3}$/.test(limitSetting))throw new Error()
    const dailyLimit=limitSetting===undefined?50:Number(limitSetting)
    // Kept well under the shared 10,000-account capacity guard that invited and operator accounts also use.
    if(dailyLimit>1000)throw new Error()
    const openSignup=open?{dailyLimit}:null
    const installationOwnerId = env.SENTINEL_INSTALLATION_OWNER_ID || undefined
    if (installationOwnerId !== undefined && !/^[A-Za-z0-9_-]{16,128}$/.test(installationOwnerId)) throw new Error()
    return { origin: url.origin, secret, database, local: localDatabase, workspaceId, email, turnstile, trustedIpHeader, openSignup, installationOwnerId }
  } catch { throw new Error('Identity configuration is incomplete or unsafe') }
}

export function identityPoolOptions(connectionString: string, local: boolean): PoolConfig {
  const url = new URL(connectionString)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.searchParams.has('options') || ['sslkey','sslcert','sslrootcert'].some(key => url.searchParams.has(key))) throw new Error('Identity database configuration is invalid')
  assertDatabaseUrlParameters(url)
  const loopback = ['127.0.0.1','localhost','[::1]','::1'].includes(url.hostname)
  const sslmode = url.searchParams.get('sslmode')
  const ssl = sslmode === 'verify-full' ? { rejectUnauthorized: true as const } : loopback && local && (sslmode === 'disable' || sslmode === null) ? false : null
  if (ssl === null) throw new Error('Identity database requires verified TLS')
  url.searchParams.delete('sslmode')
  return { connectionString: url.toString(), ssl, options: '-c search_path=sentinel_identity', max: 3, connectionTimeoutMillis: 3000, idleTimeoutMillis: 10000, statement_timeout: 10000, query_timeout: 12000 }
}
