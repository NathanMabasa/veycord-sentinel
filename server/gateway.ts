import type { BudgetConsumer } from './workspace-budget.js'
import publicApp from './app.js'
import { createPrivateApi } from './private-api.js'
import { identityConfig } from './identity/config.js'
import { clientNetworks } from './identity/request-budget.js'
import { createSessionGuard } from './identity/session-guard.js'
import { identityError, createIdentityService } from './identity/service.js'
import { PostgresStore } from './storage/postgres-store.js'
import { createCollectorApi } from './collector-api.js'
import { COLLECTOR_PREFIX } from './collector-contract.js'
import { KevCatalog } from './kev-catalog.js'
import { aiSettings, createAiClient } from './ai/client.js'
import { createAiDesk } from './ai/desk.js'
import { createConnectionWatch, createFindingMailer, createLevelNotice } from './finding-alerts.js'
import { createWeeklyMailer } from './weekly-email.js'
import { createLiveSignals } from './live.js'
import { checkerUrl, createCheckerClient, createUptimeSchedule, operatorAlerts, reportTrouble } from './uptime/schedule.js'
import { geoLookupFromEnvironment } from './geo/country-lookup.js'

export type ServerEnvironment = Record<string,string | undefined>
export function createGateway(env: ServerEnvironment = process.env) {
  const identity = identityConfig(env)
  const tooManySessionChecks = createSessionGuard()
  if (identity && env.SENTINEL_PRIVATE_ENABLED !== 'true') throw new Error('Identity requires the private workspace')
  if (env.SENTINEL_OPERATOR_API_ENABLED !== undefined && !['true','false'].includes(env.SENTINEL_OPERATOR_API_ENABLED)) throw new Error('Operator API configuration is invalid')
  // Off unless explicitly enabled: this service key bypasses accounts, MFA and roles, so a missing setting must
  // never turn it on.
  const operatorApiEnabled = env.SENTINEL_OPERATOR_API_ENABLED === 'true'
  const geo = geoLookupFromEnvironment(env)
  let identityService: Promise<Awaited<ReturnType<typeof createIdentityService>>> | undefined
  const getIdentity = () => {
    if (!identity) throw new Error('Identity is disabled')
    if (!identityService) identityService = createIdentityService(identity, { countryOf: geo.countryOf }).catch(error => { identityService = undefined; throw error })
    return identityService
  }
  let workspaceApp: ReturnType<typeof createPrivateApi> | undefined
  let store: PostgresStore | undefined
  let privateApp: ReturnType<typeof createPrivateApi> | undefined
  let collectorApp: ReturnType<typeof createCollectorApi> | undefined
  let stopKevRefresh: (() => void) | undefined
  let stopUptime: (() => Promise<void>) | undefined
  let stopFindingEmails: (() => Promise<void>) | undefined
  let stopWeeklyEmails: (() => Promise<void>) | undefined
  let stopConnectionWatch: (() => Promise<void>) | undefined
  const live = createLiveSignals()
  const aiConnection = aiSettings(env)
  if (aiConnection && (!identity || env.SENTINEL_PRIVATE_ENABLED !== 'true')) throw new Error('Veycord AI requires accounts and the private workspace')
  const uptimeChecker = checkerUrl(env.SENTINEL_UPTIME_CHECKER_URL)
  if (uptimeChecker && (!identity || env.SENTINEL_PRIVATE_ENABLED !== 'true')) throw new Error('Uptime monitoring requires accounts and the private workspace')
  if (env.SENTINEL_COLLECTOR_ENABLED !== undefined && !['true','false'].includes(env.SENTINEL_COLLECTOR_ENABLED)) throw new Error('Collector configuration is invalid')
  if (env.SENTINEL_ENDPOINTS_ENABLED !== undefined && !['true','false'].includes(env.SENTINEL_ENDPOINTS_ENABLED)) throw new Error('Endpoint configuration is invalid')
  if (env.SENTINEL_COLLECTOR_ENABLED === 'true' && env.SENTINEL_PRIVATE_ENABLED !== 'true') throw new Error('Collector requires the private workspace')
  if (env.SENTINEL_PRIVATE_ENABLED && !['true','false'].includes(env.SENTINEL_PRIVATE_ENABLED)) throw new Error('Private workspace configuration is invalid')
  if (env.SENTINEL_PRIVATE_ENABLED === 'true') {
    const connectionString = env.DATABASE_URL
    const workspaceId = env.SENTINEL_WORKSPACE_ID
    const token = env.SENTINEL_API_TOKEN
    if (!connectionString || !workspaceId || !token || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId) || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) throw new Error('Private workspace configuration is incomplete')
    store = new PostgresStore({connectionString,workspaceId,allowLocalInsecure:env.SENTINEL_ALLOW_LOCAL_DATABASE === 'true',identityEnabled:Boolean(identity),countryOf:geo.countryOf,onChange:live.changed})
    if (operatorApiEnabled) privateApp = createPrivateApi({store,token,geoConfigured:geo.configured})
    if (env.SENTINEL_COLLECTOR_ENABLED === 'true') {
      const kevCatalog = new KevCatalog()
      stopKevRefresh = kevCatalog.start()
      const trustedIpHeader = identity?.trustedIpHeader
      collectorApp = createCollectorApi(store, kevCatalog, trustedIpHeader ? { clientNetworks: request => clientNetworks(request.headers.get(trustedIpHeader)) } : {})
    }
    const dataStore = store
    const checkWebsite = uptimeChecker ? createCheckerClient(uptimeChecker) : null
    if (checkWebsite) stopUptime = createUptimeSchedule({ store, check: checkWebsite, alert: operatorAlerts(), notify: identity?.email ? async email => (await getIdentity()).sendUptimeAlert(email) : null }).start()
    if (identity?.email) stopFindingEmails = createFindingMailer({ store, alert: operatorAlerts(), notify: async email => (await getIdentity()).sendFindingAlert(email) }).start()
    if (identity?.email) stopWeeklyEmails = createWeeklyMailer({ store, alert: operatorAlerts(), notify: async email => (await getIdentity()).sendWeeklyEmail(email) }).start()
    if (identity && env.SENTINEL_COLLECTOR_ENABLED === 'true') stopConnectionWatch = createConnectionWatch({ store, alert: operatorAlerts() }).start()
    if (identity) workspaceApp = createPrivateApi({store,token,prefix:'/api/workspace/v1',authenticate:async(c,next)=>{
      try {
        const authorization = await (await getIdentity()).authorize(c.req.raw)
        if (authorization.response) return authorization.response
        c.set('workspaceBudget', authorization.consumeBudget)
        c.set('workspaceId', authorization.workspaceId)
        c.set('userId', authorization.userId)
        await dataStore.runInWorkspace(authorization.workspaceId, async()=>dataStore.runAsActor(authorization.userId, async()=>{await next()}))
      } catch { reportTrouble('workspace.unavailable'); return identityError(503,'WORKSPACE_UNAVAILABLE','The private workspace is temporarily unavailable') }
    },team:{list:async request=>(await getIdentity()).listTeam(request),cancelInvitation:async(request,email)=>(await getIdentity()).cancelInvitation(request,email),changeMember:async(request,id,role)=>(await getIdentity()).changeMember(request,id,role)},issueInvitation:async(request,input)=> (await getIdentity()).issueInvitation(request,input),manageCollector:async request=>(await getIdentity()).authorizeFreshWorkspaceAdmin(request),collectorEnabled:env.SENTINEL_COLLECTOR_ENABLED==='true',endpoints:{store:dataStore,enabled:env.SENTINEL_ENDPOINTS_ENABLED==='true'},uptime:{store:dataStore,check:checkWebsite,emailAlerts:Boolean(identity.email)},findingAlerts:{store:dataStore,emailAlerts:Boolean(identity.email),tellReduced:createLevelNotice(async(workspaceId,message)=>(await getIdentity()).emailFindingMessage(workspaceId,message),operatorAlerts())},live,ai:{store:dataStore,desk:aiConnection?createAiDesk(dataStore,createAiClient(aiConnection)):null},geoConfigured:geo.configured,signInOrigins:async request=>(await getIdentity()).authFailureOrigins(request),consumeBudget:async(kind,c)=>{
      const consume=c.get('workspaceBudget') as BudgetConsumer | undefined
      if(!consume)throw new Error('Verified workspace budget missing')
      return consume(kind)
    }})
  }
  return {
    async fetch(request: Request): Promise<Response> {
      const path = new URL(request.url).pathname
      // Here, so no route that looks up a session can be added without it.
      if (identity && tooManySessionChecks(request.headers.get('cookie'), identity.trustedIpHeader ? clientNetworks(request.headers.get(identity.trustedIpHeader))?.[0] ?? null : null)) return identityError(429,'RATE_LIMITED','Too many requests. Wait a minute, then try again.')
      if (path === COLLECTOR_PREFIX || path.startsWith(`${COLLECTOR_PREFIX}/`)) {
        if (!collectorApp) return identityError(503,'COLLECTOR_DISABLED','Collector ingestion is not configured on this installation')
        return collectorApp.fetch(request)
      }
      if (path === '/api/session/v1' || path === '/api/auth' || path.startsWith('/api/auth/')) {
        if (!identity) return identityError(503,'AUTH_DISABLED','Account sign-in is not configured on this installation')
        try { return await (await getIdentity()).handle(request) } catch { reportTrouble('identity.unavailable'); return identityError(503,'AUTH_UNAVAILABLE','Authentication is temporarily unavailable') }
      }
      if (path === '/api/feedback/v1/bug-reports') {
        if (!identity) return identityError(503,'AUTH_DISABLED','Account sign-in is not configured on this installation')
        try { return await (await getIdentity()).submitBugReport(request) } catch { reportTrouble('identity.unavailable'); return identityError(503,'FEEDBACK_UNAVAILABLE','Bug reporting is temporarily unavailable') }
      }
      if (path === '/api/installation/v1/bug-reports') {
        if (!identity?.installationOwnerId) return identityError(404,'NOT_FOUND','Installation administration is unavailable')
        try { return await (await getIdentity()).listBugReports(request) } catch { reportTrouble('identity.unavailable'); return identityError(503,'INSTALLATION_UNAVAILABLE','Installation administration is temporarily unavailable') }
      }
      if (path === '/api/workspace/v1' || path.startsWith('/api/workspace/v1/')) {
        if (!workspaceApp) return identityError(503,'AUTH_DISABLED','Account sign-in is not configured on this installation')
        return workspaceApp.fetch(request)
      }
      if (path === '/api/private/v1' || path.startsWith('/api/private/v1/')) {
        if (!privateApp && operatorApiEnabled) return Response.json({error:{code:'PRIVATE_UNAVAILABLE',message:'Private workspace is not configured on this server.'}},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}})
        if (!privateApp) return Response.json({error:{code:'NOT_FOUND',message:'Route not found.'}},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}})
        return privateApp.fetch(request)
      }
      return publicApp.fetch(request)
    },
    /** First thing on shutdown: waiting screens would keep the server open, and an email started now might be sent twice. */
    prepareToClose() { live.close(); void stopFindingEmails?.(); void stopWeeklyEmails?.() },
    async close() { live.close(); stopKevRefresh?.(); await stopUptime?.(); await stopFindingEmails?.(); await stopWeeklyEmails?.(); await stopConnectionWatch?.(); await store?.close(); if(identityService) await (await identityService).close() },
  }
}
