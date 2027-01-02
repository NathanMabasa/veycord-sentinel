import { Pool } from 'pg'
import { consumeWorkspaceBudget, type WorkspaceBudgetKind } from '../workspace-budget.js'
import { IDENTITY_SCHEMA_VERSION } from './schema-version.js'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { identityPoolOptions, type IdentityConfig } from './config.js'
import { makeIdentity, SESSION_HOURS, SESSION_IDLE, type IdentityOptions } from './options.js'
import { createVerificationMailer } from './email.js'
import { verifySignupChallenge } from './turnstile.js'
import { budgetBuckets, clientNetworks, type Budget } from './request-budget.js'
import { TERMS_VERSION } from './terms.js'
import { hashSignupCode, sendSignupCode } from './signup-code.js'
import { deleteOwnAccount, DeletionOutcomeUnknown, deletionRefusal, previewOwnDeletion } from './account-deletion.js'
import { claimPasswordAttempt, knownBrowserCookie, purgePasswordFailures, returnPasswordAttempt, signedInBucket, signInBucket, signInChangeBucket } from './password-limit.js'
import { finishAuthenticatorChange, replaceRecoveryCodes, startAuthenticatorChange } from './authenticator.js'
import { isLeakedPassword } from './leaked-password.js'
import type { CountryOf } from '../geo/country-lookup.js'
import { parseBugReport } from './bug-report.js'
import type { FindingEmail, UptimeEmail, WeeklyEmail } from '../data-model.js'
import { findingMessage, type FindingMessage } from '../finding-alerts.js'
import { weeklyMessage } from '../weekly-email.js'
import { uptimeMessage } from '../uptime/message.js'
import { reportTrouble } from '../uptime/schedule.js'
import { isEmail, isPlainEmail, ValidationError } from '../private-validation.js'
import { BodyLimitError, BodyTimeoutError, readBoundedJson } from '../receiver-guard.js'

const AI_FINDING = /^\/ai\/findings\/[0-9a-f-]{36}$/i
const AI_CASE = /^\/ai\/cases\/[0-9a-f-]{36}$/i
const WORKSPACE_READ = new Set(['/health', '/rules', '/summary', '/analytics', '/attack-origins', '/events', '/event-counts', '/findings', '/source-health', '/cases', '/members', '/sources', '/endpoints', '/uptime', '/ai', '/live', '/finding-alerts'])
const CASE_ITEM = /^\/cases\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENDPOINT_PROCESSES = /^\/endpoints\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/processes$/i
const FINDING_ITEM = /^\/findings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FINDING_STORY = /^\/findings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/story$/i
const BODY_TIMEOUT_MS = 5000
const AUTH_POST = new Set(['/sign-in/email','/sign-up/email','/send-verification-email','/confirm-email','/request-password-reset','/reset-password','/sign-out','/two-factor/enable','/two-factor/verify-totp','/two-factor/verify-backup-code','/change-password','/revoke-other-sessions','/invitation/preview','/invitation/accept','/workspace/leave','/recovery-codes','/authenticator/start','/authenticator/confirm','/delete-account/preview','/delete-account'])
export type WorkspaceRole = 'admin' | 'analyst' | 'viewer'
const INVITATION_INVALID='This invitation does not work for this account. It may have been used or cancelled, it may have ended, or it was sent to another address. If that is another address of yours, sign out, open the link again and sign in with that address. Otherwise, ask the person who invited you for a new one.'
const CONFIRMATION_INVALID='This confirmation link is invalid or expired. Ask for a new link, or sign in if you already confirmed your email.'
const CODE_INVALID='That code was not accepted. Use the newest code we sent, in the browser you signed up with. Codes stop working after 15 minutes or five wrong tries. If you already confirmed your email, sign in.'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Text-direction marks are refused too: they can make a name or workspace read as something else on screen.
const CONTROL_CHARACTERS=/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u
// __Host- needs Secure, so plain-HTTP local development keeps the unprefixed name.
export function signupCookieName(origin:string){return origin.startsWith('https:')?'__Host-veycord_signup':'veycord_signup'}
export function signupNonce(request:Request,origin:string){
  const name=signupCookieName(origin);let found:string|undefined
  for(const pair of (request.headers.get('cookie')??'').split(';')){const i=pair.indexOf('=');if(i>0&&pair.slice(0,i).trim()===name){
    // A second copy may have been planted by a sibling subdomain or an injected header, so neither copy is trusted.
    if(found!==undefined)return null
    found=pair.slice(i+1).trim()
  }}
  return found!==undefined&&/^[A-Za-z0-9_-]{43}$/.test(found)?found:null
}
export function identityError(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status, headers: { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' } })
}
const passwordLeaked=()=>identityError(400,'PASSWORD_LEAKED','This password is in a list of passwords leaked from other websites, so others may guess it. Choose a different one.')
export async function createIdentityService(config: IdentityConfig, options: { countryOf?: CountryOf } = {}) {
  const pool = new Pool(identityPoolOptions(config.database, config.local)); pool.on('error', () => {})
  // A connection in use has no other listener, and an unhandled error there would stop the whole process.
  pool.on('connect', client => { client.on('error', () => {}) })
  try {
    const row = (await pool.query<{ unsafe: boolean }>(`
      SELECT (
        r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit
        OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
        OR EXISTS (
          SELECT 1 FROM pg_class owned JOIN pg_namespace ns ON ns.oid = owned.relnamespace
          WHERE owned.relowner = r.oid AND ns.nspname IN ('sentinel_identity', 'public')
        )
        OR has_schema_privilege(current_user, 'sentinel_identity', 'CREATE')
        OR has_schema_privilege(current_user, 'public', 'CREATE')
        OR has_table_privilege(current_user, 'sentinel_identity.memberships', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
        OR has_table_privilege(current_user, 'sentinel_identity.security_audit', 'UPDATE,DELETE,TRUNCATE,TRIGGER')
        OR EXISTS (
          SELECT 1 FROM pg_class telemetry JOIN pg_namespace ns ON ns.oid = telemetry.relnamespace
          WHERE ns.nspname = 'public' AND telemetry.relkind IN ('r','p','v','m','f')
            AND has_table_privilege(current_user, telemetry.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
        )
      ) AS unsafe FROM pg_roles r WHERE r.rolname = current_user
    `)).rows[0]
    if (!row || row.unsafe) throw new Error('Identity role must be restricted')
    const versions = (await pool.query<{version:number}>('SELECT version FROM sentinel_identity.schema_version ORDER BY version')).rows.map(row=>row.version)
    if (versions.length!==IDENTITY_SCHEMA_VERSION || versions.some((version,index)=>version!==index+1)) throw new Error('Identity schema upgrade required')
  } catch { await pool.end(); throw new Error('Identity database schema or runtime privileges are invalid') }
  const mailer = createVerificationMailer(config)
  const auth = makeIdentity(config, pool, { mailer })
  async function overBudget(budgets: Budget[]) {
    if(!budgets.length)return false
    const rows=(await pool.query<{ bucket:string; attempts:number }>(`INSERT INTO sentinel_identity.request_budget (bucket,started_at,attempts) SELECT key,date_trunc('minute',now()),1 FROM unnest($1::text[]) AS key ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN request_budget.started_at<date_trunc('minute',now()) THEN 1 ELSE request_budget.attempts+1 END, started_at=date_trunc('minute',now()) RETURNING bucket,attempts`,[budgets.map(budget=>budget.key)])).rows
    const attempts=new Map(rows.map(row=>[row.bucket,row.attempts]))
    return budgets.some(budget=>(attempts.get(budget.key)??0)>budget.limit)
  }
  let lastSweep=0
  // Per-client rows would otherwise accumulate for every address that ever called. Locked rows are skipped so the
  // sweep never waits on, or deadlocks with, a request that is charging the same bucket.
  async function sweepExpiredBudgets() {
    if(Date.now()-lastSweep<60000)return
    lastSweep=Date.now()
    try {
      // The table holds 10,000 sessions for everyone. Ended ones, and more than 20 for one person, would otherwise
      // fill it and lock everybody out. Sessions that passed the authenticator are kept first.
      await pool.query(`DELETE FROM sentinel_identity.session WHERE id IN (SELECT id FROM (
        SELECT id, "expiresAt"<now() OR "lastActiveAt"<now()-interval '${SESSION_IDLE}' OR "createdAt"<now()-interval '${SESSION_HOURS} hours' AS ended,
               row_number() OVER (PARTITION BY "userId" ORDER BY ("mfaVerifiedAt" IS NOT NULL) DESC, "lastActiveAt" DESC) AS place
          FROM sentinel_identity.session) s WHERE ended OR place>20)`)
    } catch { /* The next pass retries. */ }
    try {
      for(let batch=0;batch<20;batch++){
        const deleted=await pool.query(`DELETE FROM sentinel_identity.request_budget WHERE ctid IN (SELECT ctid FROM sentinel_identity.request_budget WHERE started_at<now()-interval '10 minutes' LIMIT 5000 FOR UPDATE SKIP LOCKED)`)
        if((deleted.rowCount??0)<5000)break
      }
      await purgePasswordFailures(pool)
      await pool.query('SELECT sentinel_identity.purge_expired_open_signups()')
      await pool.query('SELECT sentinel_identity.purge_identity_retention()')
      await pool.query('SELECT sentinel_identity.purge_dashboard_retention()')
    } catch { /* A missed sweep only delays cleanup; the next pass retries. */ }
  }
  async function notifyExistingUser(user:{id:string;email:string}) {
    // Failures stay silent: the caller must get the same response whether or not the address has an account.
    try {
      if(!mailer||!(await pool.query<{ok:boolean}>('SELECT sentinel_identity.claim_existing_account_notice($1) AS ok',[user.id])).rows[0]?.ok)return
      await mailer.sendExistingAccount(user.email)
    } catch { /* see above */ }
  }
  async function audit(action: string, userId: string | null, success: boolean) {
    // Owner decision 2026-12-12: a full or failing audit table must not lock every account out, so the write fails
    // open and raises an operator alert. The alert carries only the action and a fixed reason, never request data.
    try { await pool.query('INSERT INTO sentinel_identity.security_audit (action,user_id,success) VALUES ($1,$2,$3)', [action,userId,success]) }
    catch (error) { console.error(JSON.stringify({ level:'alert', event:'security_audit.write_failed', action, reason: error instanceof Error && error.message.includes('Identity capacity reached') ? 'capacity' : 'error' })) }
  }
  // Only the approximate country of a refused attempt is kept. The address is read from the trusted proxy header,
  // resolved in this process and dropped; without a trusted header the location is recorded as unknown (ZZ).
  async function recordAuthFailure(request: Request, userId: string | null, email: unknown) {
    try {
      const address = config.trustedIpHeader ? request.headers.get(config.trustedIpHeader) : null
      const country = address && options.countryOf ? options.countryOf(address) : null
      const recorded = (await pool.query<{ ok: boolean }>('SELECT sentinel_identity.record_auth_failure($1,$2,$3) AS ok', [userId, typeof email === 'string' && email.length <= 254 ? email : null, country ?? 'ZZ'])).rows[0]?.ok
      if (recorded === false) console.warn(JSON.stringify({ level: 'alert', event: 'auth_failure_origins.cap_reached', message: 'Refused sign-in counts are at the row cap; check the retention sweep' }))
    } catch { /* A missed count must never change the answer to the caller. */ }
  }
  async function session(request: Request) {
    const current = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } })
    if (!current) return null
    const active = await pool.query<{ mfaVerifiedAt: Date | null }>(`UPDATE sentinel_identity.session SET "lastActiveAt"=CASE WHEN $2 THEN "lastActiveAt" ELSE now() END WHERE id=$1 AND "lastActiveAt">now()-interval '${SESSION_IDLE}' AND "createdAt">now()-interval '${SESSION_HOURS} hours' AND "expiresAt">now() RETURNING "mfaVerifiedAt"`, [current.session.id, request.headers.has('x-veycord-background')])
    if (!active.rows[0]) { await pool.query('DELETE FROM sentinel_identity.session WHERE id=$1',[current.session.id]); return null }
    const requestedWorkspace = request.headers.get('x-veycord-workspace-id')
    if (requestedWorkspace && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedWorkspace)) return null
    const workspaces=(await pool.query<{workspaceId:string;workspaceName:string;role:WorkspaceRole}>('SELECT m.workspace_id AS "workspaceId",COALESCE(d.name,\'Workspace \'||left(m.workspace_id::text,8)) AS "workspaceName",m.role FROM sentinel_identity.memberships m LEFT JOIN sentinel_identity.workspace_directory d ON d.workspace_id=m.workspace_id WHERE m.user_id=$1 AND m.active=true ORDER BY m.workspace_id',[current.user.id])).rows
    const workspaceId = requestedWorkspace ?? config.workspaceId
    const membership = workspaces.find(item=>item.workspaceId===workspaceId)
    const installationOwner = current.user.id === config.installationOwnerId && current.user.emailVerified === true
    return { userId: current.user.id, name: current.user.name, email: current.user.email, sessionId:current.session.id, workspaceId:workspaceId??null, workspaces, enrolled: current.user.twoFactorEnabled === true, mfa: current.user.twoFactorEnabled === true && active.rows[0].mfaVerifiedAt !== null, verifiedAt:active.rows[0].mfaVerifiedAt, role: membership?.role ?? null, installationOwner }
  }
  async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url)
      if (url.origin !== config.origin || url.search) return identityError(400,'INVALID_REQUEST','Authentication request could not be validated')
      if (url.pathname === '/api/auth/config') {
        if (request.method !== 'GET') return identityError(405,'METHOD_NOT_ALLOWED','Method not allowed')
        const signupEnabled=Boolean(mailer&&config.turnstile)
        const passwordResetEnabled=Boolean(mailer&&config.turnstile)
        return Response.json({data:{signupEnabled,openSignup:Boolean(signupEnabled&&config.openSignup),passwordResetEnabled,termsVersion:TERMS_VERSION,turnstileSiteKey:passwordResetEnabled?config.turnstile!.siteKey:null}},{headers:{'Cache-Control':'no-store'}})
      }
      if (url.pathname === '/api/session/v1') {
        if (request.method !== 'GET') return identityError(405,'METHOD_NOT_ALLOWED','Method not allowed')
        let current = await session(request)
        // Retries workspace creation if it failed during email confirmation; a no-op for everyone else.
        if (current && current.workspaces.length===0 && (await pool.query<{id:string|null}>('SELECT sentinel_identity.provision_open_signup_workspace($1,$2) AS id',[current.userId,current.email])).rows[0]?.id) current = await session(request)
        // The same for an invited account: its confirmation may have been saved just before the workspace was assigned.
        if (current && current.workspaces.length===0 && (await pool.query<{id:string|null}>('SELECT sentinel_identity.redeem_reserved_signup_invite($1,$2) AS id FROM sentinel_identity."user" WHERE id=$1 AND "emailVerified"',[current.userId,current.email])).rows[0]?.id) current = await session(request)
        return Response.json({ data: current ? { name: current.name, email: current.email, enrolled:current.enrolled, mfa:current.mfa, role:current.role, workspaceId:current.workspaceId, workspaces:current.workspaces, ...(current.installationOwner && current.mfa ? { installationOwner:true } : {}) } : null },{headers:{'Cache-Control':'no-store'}})
      }
      const path = url.pathname.slice('/api/auth'.length)
      if (request.method !== 'POST' || !AUTH_POST.has(path)) return identityError(404,'NOT_FOUND','Authentication route not available')
      const networks=config.trustedIpHeader?clientNetworks(request.headers.get(config.trustedIpHeader))??['unidentified']:null
      const budgetExceeded=async(email:unknown,phases:readonly Budget['phase'][]=['client','account'])=>{
        const budgets=budgetBuckets(path,networks,email)
        await sweepExpiredBudgets()
        for(const phase of phases)if(await overBudget(budgets.filter(budget=>budget.phase===phase)))return true
        return false
      }
      const resetRequestAccepted=()=>Response.json({status:true,message:'If this email exists in our system, check your email for the reset link'},{headers:{'Cache-Control':'no-store'}})
      if (request.headers.get('origin') !== config.origin || !/^application\/json(?:;.*)?$/i.test(request.headers.get('content-type') ?? '')) return identityError(403,'ORIGIN_FORBIDDEN','Use the configured private application origin')
      let body: Record<string,unknown>
      try { const value=await readBoundedJson(request,8192,BODY_TIMEOUT_MS); if(!value||typeof value!=='object'||Array.isArray(value))throw new ValidationError(); body=value as Record<string,unknown> } catch(error) {
        if(error instanceof BodyLimitError)return identityError(413,'BODY_TOO_LARGE','Authentication request is too large')
        if(error instanceof BodyTimeoutError)return identityError(408,'REQUEST_TIMEOUT','The request took too long to arrive. Try again.')
        return identityError(400,'INVALID_REQUEST','Authentication request could not be validated')
      }
      // Never accept remembered-device bypass or alternate enrollment methods.
      delete body.trustDevice; if(path==='/two-factor/enable')body.method='totp'
      let resetAccount:string|undefined
      if(path==='/request-password-reset'||path==='/reset-password'){
        if(!mailer||!config.turnstile)return identityError(503,'PASSWORD_RESET_UNAVAILABLE','Password recovery is not configured on this installation.')
        if(path==='/request-password-reset'){
          const email=typeof body.email==='string'?body.email.trim().toLowerCase():''
          if(!isEmail(email))return identityError(400,'INVALID_REQUEST','Enter a valid email address.')
          // The client budget is the same for every address, so its 429 reveals nothing and it guards the bot check.
          // The account budget comes after the bot check, so locking one victim out of recovery costs a solved
          // challenge per request, and it answers like any other address: a 429 only confirmed accounts could reach
          // would reveal which addresses exist.
          if(await budgetExceeded(email,['client']))return identityError(429,'RATE_LIMITED','Too many authentication requests. Wait a minute and try again.')
          const challenge=body.turnstileToken;delete body.turnstileToken
          if(!await verifySignupChallenge(challenge,config.turnstile.secret,new URL(config.origin).hostname,'password-reset'))return identityError(400,'SECURITY_CHECK_REQUIRED','Complete the security check and try again.')
          if(await budgetExceeded(email,['account']))return resetRequestAccepted()
          body.email=email
          const confirmed=(await pool.query<{id:string}>('SELECT id FROM sentinel_identity."user" WHERE email=$1 AND "emailVerified"=true',[email])).rows[0]
          if(!confirmed){randomBytes(18);await pool.query('SELECT 1 FROM sentinel_identity.verification WHERE identifier=$1 LIMIT 1',['dummy-verification-token']);return resetRequestAccepted()}
          resetAccount=confirmed.id
        }else{
          const token=typeof body.token==='string'?body.token:''
          const newPassword=typeof body.newPassword==='string'?body.newPassword:''
          if(!/^[A-Za-z0-9]{24}$/.test(token)||newPassword.length<14||newPassword.length>128)return identityError(400,'INVALID_REQUEST','The password reset link or new password is invalid.')
        }
      }
      let inviteHash:string|undefined
      let openSignup:{email:string;workspaceName:string;nonce:string;tookPlace:boolean}|undefined
      if (path === '/change-password' || path === '/revoke-other-sessions') {
        const current=await session(request)
        if(!current?.mfa || !current.verifiedAt || Date.now()-current.verifiedAt.getTime()>300000) return identityError(403,'FRESH_MFA_REQUIRED','Verify an authenticator code before changing account security')
        if(path==='/change-password')body.revokeOtherSessions=true
      }
      if(path!=='/request-password-reset'&&await budgetExceeded(body.email))return identityError(429,'RATE_LIMITED','Too many authentication requests. Wait a minute and try again.')
      if(path==='/delete-account/preview'||path==='/delete-account'){
        const current=await session(request)
        if(!current?.mfa||!current.verifiedAt||Date.now()-current.verifiedAt.getTime()>300000)return identityError(403,'FRESH_MFA_REQUIRED','Verify an authenticator code first. It counts for five minutes.')
        if(current.installationOwner)return identityError(409,'DELETION_REFUSED','This account runs the installation, so it cannot be deleted here. Use the command on the server.')
        const own={userId:current.userId,sessionId:current.sessionId,installation:config.workspaceId}
        try {
          if(path==='/delete-account/preview')return Response.json({data:{workspaces:await previewOwnDeletion(pool,own)}},{headers:{'Cache-Control':'no-store'}})
          const approved=body.workspaces,password=body.password
          if(!Array.isArray(approved)||approved.length>100||approved.some(id=>typeof id!=='string'||!UUID.test(id))||typeof password!=='string'||!password||password.length>128)return identityError(400,'INVALID_REQUEST','Enter your password and check the list again.')
          const bucket=signedInBucket(config.secret,current.userId)
          if(!await claimPasswordAttempt(pool,bucket))return identityError(429,'PASSWORD_ATTEMPTS','Too many wrong passwords in the last day. Try again tomorrow.')
          const headers=new Headers(request.headers);headers.delete('content-length')
          if(!await auth.api.verifyPassword({body:{password},headers}).then(result=>result.status===true,()=>false)){await audit('account.delete',current.userId,false);return identityError(401,'PASSWORD_REJECTED','That password was not accepted. Nothing was deleted.')}
          await returnPasswordAttempt(pool,bucket)
          if(!await deleteOwnAccount(pool,own,approved as string[]))console.error(JSON.stringify({level:'alert',event:'security_audit.write_failed',action:'account.deleted',reason:'capacity'}))
        } catch(error) {
          if(path==='/delete-account'&&error instanceof DeletionOutcomeUnknown)return identityError(503,'OUTCOME_UNKNOWN','The connection was lost at the last step. Reload this page to see whether the account is still there.')
          const refusal=deletionRefusal(error)
          if(!refusal)throw error
          return identityError(refusal.code==='busy'?503:409,'DELETION_REFUSED',`${refusal.message}. Nothing was deleted.`)
        }
        // Not awaited: the account is gone, and a slow mail service must not make that look uncertain.
        if(mailer)void mailer.sendAccountDeleted(current.email).catch(()=>audit('account.deleted_email',current.userId,false))
        const gone=Response.json({data:{deleted:true}},{headers:{'Cache-Control':'no-store'}})
        for(const pair of (request.headers.get('cookie')??'').split(';')){const name=pair.split('=')[0].trim();if(/^(?:__Secure-|__Host-)?veycord[._][A-Za-z0-9._-]+$/.test(name))gone.headers.append('Set-Cookie',`${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${config.origin.startsWith('https:')?'; Secure':''}`)}
        return gone
      }
      if(path==='/invitation/preview'||path==='/invitation/accept'){
        // For people who already have an account. Signing up with an invitation still never says whether an account exists.
        const current=await session(request)
        if(!current?.mfa||!current.verifiedAt)return identityError(401,'SIGN_IN_REQUIRED','Sign in first, then open the invitation again.')
        const token=body.inviteToken
        if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return identityError(400,'INVITE_INVALID',INVITATION_INVALID)
        const own=[current.userId,current.sessionId,createHash('sha256').update(token).digest('hex')]
        if(path==='/invitation/preview'){
          const found=(await pool.query<{workspace_name:string;invited_by:string|null;role:WorkspaceRole;member:boolean}>('SELECT * FROM sentinel_identity.preview_invitation($1,$2,$3)',own)).rows[0]
          if(!found)return identityError(400,'INVITE_INVALID',INVITATION_INVALID)
          // A minute is kept in hand, so a code that counts now still counts when the person presses the button.
          return Response.json({data:{workspaceName:found.workspace_name,invitedBy:found.invited_by,role:found.role,member:found.member,codeNeeded:Date.now()-current.verifiedAt.getTime()>240000}},{headers:{'Cache-Control':'no-store'}})
        }
        const result=(await pool.query<{outcome:string;joined_workspace:string|null}>('SELECT * FROM sentinel_identity.accept_invitation($1,$2,$3)',own)).rows[0]
        if(result.outcome==='not_recent')return identityError(403,'FRESH_MFA_REQUIRED','Enter a code first. It counts for five minutes.')
        if(result.outcome==='member')return identityError(409,'ALREADY_MEMBER','You are already in this workspace, so nothing was changed.')
        await audit('invitation.accepted',current.userId,result.outcome==='joined')
        return result.outcome==='joined'?Response.json({data:{workspaceId:result.joined_workspace}},{headers:{'Cache-Control':'no-store'}}):identityError(400,'INVITE_INVALID',INVITATION_INVALID)
      }
      if(path==='/workspace/leave'){
        const current=await session(request)
        if(!current?.mfa)return identityError(401,'SIGN_IN_REQUIRED','Sign in first.')
        const target=body.workspaceId
        if(typeof target!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target))return identityError(400,'WORKSPACE_INVALID','Choose a workspace.')
        const {outcome}=(await pool.query<{outcome:string}>('SELECT sentinel_identity.leave_workspace($1,$2,$3) AS outcome',[current.userId,current.sessionId,target])).rows[0]
        if(outcome==='not_recent')return identityError(403,'FRESH_MFA_REQUIRED','Enter a code first. It counts for five minutes.')
        if(outcome==='not_member')return identityError(404,'NOT_A_MEMBER','You are not in this workspace.')
        if(outcome==='only_person')return identityError(409,'ONLY_PERSON','You are the only person in this workspace, so nobody could reach it after you. Invite someone first. Deleting your account removes this workspace too, but also takes you out of any others.')
        if(outcome!=='left')return identityError(409,'ONLY_ADMINISTRATOR','You are the only administrator. Make someone else an administrator under Team first.')
        await audit('workspace.left',current.userId,true)
        return Response.json({data:{left:true}},{headers:{'Cache-Control':'no-store'}})
      }
      if(path==='/recovery-codes'||path==='/authenticator/start'||path==='/authenticator/confirm'){
        const current=await session(request)
        if(!current?.mfa||!current.verifiedAt)return identityError(403,'FRESH_MFA_REQUIRED','Sign in first.')
        const own={userId:current.userId,sessionId:current.sessionId}
        const key=(await auth.$context).secretConfig
        // Not awaited: the change is already made, and a slow mail service must not make that look uncertain.
        const announce=(what:'codes'|'authenticator')=>{if(mailer)void mailer.sendSignInChanged(current.email,what).catch(()=>audit('account.notice_email',current.userId,false))}
        // Its first step asked for a fresh code and the password, and what that step returned counts for ten minutes.
        if(path==='/authenticator/confirm'){
          const codes=await finishAuthenticatorChange(pool,key,own,body.change,body.code)
          await audit('authenticator.replaced',current.userId,Boolean(codes))
          if(!codes)return identityError(400,'CODE_REJECTED','That code was not accepted. Use the newest code from the new entry in your app. If ten minutes have passed, start again.')
          announce('authenticator')
          return Response.json({data:{codes}},{headers:{'Cache-Control':'no-store'}})
        }
        if(Date.now()-current.verifiedAt.getTime()>300000)return identityError(403,'FRESH_MFA_REQUIRED','Enter a code first. It counts for five minutes.')
        const action=path==='/recovery-codes'?'recovery_codes.replaced':'authenticator.change_started',password=body.password
        if(typeof password!=='string'||!password||password.length>128)return identityError(400,'INVALID_REQUEST','Enter your password.')
        const bucket=signedInBucket(config.secret,current.userId)
        if(!await claimPasswordAttempt(pool,bucket))return identityError(429,'PASSWORD_ATTEMPTS','Too many wrong passwords in the last day. Try again tomorrow.')
        const headers=new Headers(request.headers);headers.delete('content-length')
        if(!await auth.api.verifyPassword({body:{password},headers}).then(result=>result.status===true,()=>false)){await audit(action,current.userId,false);return identityError(401,'PASSWORD_REJECTED','That password was not accepted. Nothing was changed.')}
        await returnPasswordAttempt(pool,bucket)
        if(!await claimPasswordAttempt(pool,signInChangeBucket(config.secret,current.userId,'changes',current.email)))return identityError(429,'CHANGE_LIMIT','You changed this too often today. Try again tomorrow.')
        if(path==='/recovery-codes'){
          const codes=await replaceRecoveryCodes(pool,key,own)
          await audit(action,current.userId,Boolean(codes))
          if(!codes)return identityError(409,'NOT_ENROLLED','Nothing was changed. Sign in again first.')
          announce('codes')
          return Response.json({data:{codes}},{headers:{'Cache-Control':'no-store'}})
        }
        const change=await startAuthenticatorChange(pool,key,own,current.email)
        await audit(action,current.userId,Boolean(change))
        return change?Response.json({data:change},{headers:{'Cache-Control':'no-store'}}):identityError(409,'NOT_ENROLLED','Nothing was changed. Sign in again first.')
      }
      // Each check is a request to an outside list, so it comes after the limits above.
      if(['/change-password','/reset-password','/confirm-email'].includes(path)&&(path!=='/confirm-email'||(body.code===undefined&&body.decline!==true))&&typeof body.newPassword==='string'&&body.newPassword.length>=14&&body.newPassword.length<=128&&await isLeakedPassword(body.newPassword))return passwordLeaked()
      if(path==='/confirm-email') {
        // Without email delivery the password step below is not installed, so nothing may be confirmed.
        if(!mailer)return identityError(503,'SIGNUP_UNAVAILABLE','Email confirmation is not configured on this installation yet.')
        if(body.code!==undefined){
          const code=typeof body.code==='string'?body.code:'',email=typeof body.email==='string'?body.email.trim().toLowerCase():''
          const nonce=signupNonce(request,config.origin)
          const confirmed=/^[0-9]{8}$/.test(code)&&isEmail(email)&&nonce?(await pool.query<{id:string|null}>('SELECT sentinel_identity.confirm_signup_code($1,$2,$3) AS id',[email,createHash('sha256').update(nonce).digest('hex'),hashSignupCode(config.secret,email,code)])).rows[0]?.id??null:null
          await audit('email.confirmed',confirmed,Boolean(confirmed))
          return confirmed?Response.json({data:{verified:true}},{headers:{'Cache-Control':'no-store'}}):identityError(400,'EMAIL_CODE_INVALID',CODE_INVALID)
        }
        const token=body.token
        if(typeof token!=='string'||token.length>2048||!/^[A-Za-z0-9._-]+$/.test(token))return identityError(400,'EMAIL_CONFIRMATION_INVALID',CONFIRMATION_INVALID)
        const newPassword=body.newPassword,decline=body.decline===true
        if(newPassword!==undefined&&(typeof newPassword!=='string'||newPassword.length<14||newPassword.length>128))return identityError(400,'PASSWORD_INVALID','Choose a password of 14 to 128 characters.')
        // No callbackURL: with one, Better Auth answers invalid tokens with a redirect instead of an error status.
        const verifyURL=new URL('/api/auth/verify-email',config.origin);verifyURL.searchParams.set('token',token)
        const confirmation:NonNullable<IdentityOptions['confirmation']>={password:newPassword,reached:false,decline}
        const verified=await makeIdentity(config,pool,{mailer,confirmation}).handler(new Request(verifyURL,{method:'GET',headers:{origin:config.origin,accept:'application/json'}}))
        const outcome=await verified.json().catch(()=>null) as {status?:unknown;code?:unknown}|null
        if(decline){
          await audit('invitation.declined',null,confirmation.declined===true)
          return confirmation.declined?Response.json({data:{declined:true}},{headers:{'Cache-Control':'no-store'}}):identityError(400,'EMAIL_CONFIRMATION_INVALID',CONFIRMATION_INVALID)
        }
        // Only reached with a validly signed link, so it says nothing about an address to anyone else.
        if(verified.status===400&&outcome?.code==='PASSWORD_REQUIRED')return Response.json({error:{code:'PASSWORD_REQUIRED',message:'Choose a password to finish setting up your account.',...(confirmation.invitation?{invitation:confirmation.invitation}:{})}},{status:400,headers:{'Cache-Control':'no-store'}})
        if(verified.status!==200||outcome?.status!==true){await audit('email.confirmed',null,false);return identityError(400,'EMAIL_CONFIRMATION_INVALID',CONFIRMATION_INVALID)}
        // Better Auth also reports success for an address that was already confirmed, without running the password step.
        // Saying so stops someone retrying after a lost response from trusting a password that was never saved.
        if(newPassword!==undefined&&!confirmation.reached)return identityError(409,'ALREADY_CONFIRMED','This email address is already confirmed, so the password was not changed. Sign in, or use “Forgot password?” to set a new one.')
        await audit('email.confirmed',null,true)
        return Response.json({data:{verified:true}},{headers:{'Cache-Control':'no-store'}})
      }
      let openFields:{email:string;name:string;password:string;workspaceName:string}|undefined
      if(path==='/sign-up/email'&&body.inviteToken===undefined&&config.openSignup){
        // Checked before the bot check, so a form mistake does not use up the single-use Turnstile token.
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():''
        const name=typeof body.name==='string'?body.name.trim():''
        const password=typeof body.password==='string'?body.password:''
        const workspaceName=typeof body.workspaceName==='string'?body.workspaceName.trim():''
        if(!isPlainEmail(email)||!name||name.length>100||CONTROL_CHARACTERS.test(name)||password.length<14||password.length>128)return identityError(400,'SIGNUP_INVALID','Check your name, email address and password. Passwords need 14 to 128 characters.')
        if(!workspaceName||workspaceName.length>120||CONTROL_CHARACTERS.test(workspaceName))return identityError(400,'WORKSPACE_NAME_INVALID','Enter a workspace name of up to 120 characters.')
        if(body.acceptedTerms!==TERMS_VERSION)return identityError(400,'TERMS_REQUIRED','Accept the current Terms and Privacy notice to create an account.')
        openFields={email,name,password,workspaceName}
      }
      if(path==='/sign-up/email'||path==='/send-verification-email'){
        if(!mailer||!config.turnstile)return identityError(503,'SIGNUP_UNAVAILABLE','Email confirmation is not configured on this installation yet.')
        const challenge=body.turnstileToken;delete body.turnstileToken
        if(!await verifySignupChallenge(challenge,config.turnstile.secret,new URL(config.origin).hostname))return identityError(400,'SECURITY_CHECK_REQUIRED','Complete the security check and try again.')
      }
      if(openFields&&await isLeakedPassword(openFields.password))return passwordLeaked()
      if(openFields&&config.openSignup){
        // Charged after the bot check, so requests without a valid Turnstile token cannot use up the day's allowance.
        // Keyed, so a copy of the table cannot be turned back into addresses.
        const places=(networks??[]).filter(network=>network!=='unidentified').map(network=>createHmac('sha256',config.secret).update(`sign-up network\n${network}`).digest('hex'))
        const claimed=(await pool.query<{answer:string}>('SELECT sentinel_identity.claim_open_signup($1,$2,$3) AS answer',[config.openSignup.dailyLimit,openFields.email,places])).rows[0]?.answer
        if(claimed==='network')return identityError(429,'SIGNUP_NETWORK_LIMIT','Too many sign-ups came from your network today. Try again tomorrow, or use another connection.')
        if(claimed!=='ok'&&claimed!=='repeat')return identityError(429,'SIGNUP_LIMIT_REACHED','New sign-ups are paused for today. Try again tomorrow.')
        await pool.query('SELECT sentinel_identity.release_unconfirmed_open_signup($1)',[openFields.email])
        openSignup={email:openFields.email,workspaceName:openFields.workspaceName,nonce:randomBytes(32).toString('base64url'),tookPlace:claimed==='ok'}
        body={email:openFields.email,name:openFields.name,password:openFields.password}
      } else if(path==='/sign-up/email'){
        const token=body.inviteToken
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():''
        const name=typeof body.name==='string'?body.name.trim():''
        if(!name||name.length>100||CONTROL_CHARACTERS.test(name))return identityError(400,'SIGNUP_INVALID','Enter your name, up to 100 characters.')
        if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||!isEmail(email))return identityError(400,'INVITE_INVALID','This invitation is invalid or expired. Ask your administrator for a new invitation.')
        inviteHash=createHash('sha256').update(token).digest('hex')
        const valid=(await pool.query<{valid:boolean}>('SELECT sentinel_identity.signup_invite_valid($1,$2) AS valid',[email,inviteHash])).rows[0]?.valid
        if(!valid)return identityError(400,'INVITE_INVALID','This invitation is invalid or expired. Ask your administrator for a new invitation.')
        if(!(await pool.query<{ok:boolean}>('SELECT sentinel_identity.claim_invited_signup($1) AS ok',[inviteHash])).rows[0]?.ok)return identityError(429,'SIGNUP_LIMIT_REACHED','New accounts are paused for today. Try again tomorrow, or ask for a new invitation if yours has ended.')
        // Whoever holds the invitation link may not own the address, so no password is accepted here. This random one is
        // never shown; the person who confirms the address replaces it.
        body={email,name,password:randomBytes(32).toString('base64url')}
      }
      const headers=new Headers(request.headers); headers.delete('content-length'); headers.delete('x-forwarded-for');headers.delete('x-real-ip');headers.delete('cf-connecting-ip')
      if(path==='/sign-in/email')headers.delete('cookie')
      // Auth routes are not workspace-scoped. A malformed workspace header makes session() return null, which would
      // otherwise hide an existing session from the MFA limits below while Better Auth still verifies against it.
      headers.delete('x-veycord-workspace-id')
      const actorBefore = path === '/sign-in/email' ? null : await session(new Request(request.url,{headers}))
      const verifiesMfa = path === '/two-factor/verify-totp' || path === '/two-factor/verify-backup-code'
      if (verifiesMfa && actorBefore) {
        // Better Auth applies its challenge cap and account lockout only to sign-in. A stolen session cookie could
        // otherwise guess codes for fresh MFA (step-up) at the client-budget rate, so session-path attempts are
        // budgeted per account and count toward the same lockout as sign-in.
        // Mirrors Better Auth's assertTwoFactorNotLocked: an expired lock starts a fresh count instead of re-locking on the next typo.
        await pool.query('UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=0,"lockedUntil"=NULL WHERE "userId"=$1 AND "lockedUntil"<=now()',[actorBefore.userId])
        const locked = (await pool.query<{locked:boolean}>('SELECT "lockedUntil" IS NOT NULL AND "lockedUntil">now() AS locked FROM sentinel_identity."twoFactor" WHERE "userId"=$1',[actorBefore.userId])).rows[0]?.locked
        const key = createHash('sha256').update(`mfa-step-up\n${actorBefore.userId}`).digest('hex')
        if (locked) return identityError(429,'MFA_LOCKED','Too many incorrect codes. Wait 15 minutes and try again.')
        if (await overBudget([{ key, limit: 5, phase: 'account' }])) return identityError(429,'RATE_LIMITED','Too many authentication requests. Wait a minute and try again.')
      }
      const signupAuth=path==='/sign-up/email'?makeIdentity(config,pool,{allowSignup:true,requireEmailVerification:true,selfService:Boolean(openSignup),mailer,onExistingUser:openSignup?notifyExistingUser:undefined}):auth
      if(path==='/request-password-reset'){
        // Only confirmed addresses reach Better Auth here, so its outcome (including a full verification table)
        // must not show: every reset request ends with the answer unknown addresses get.
        const accepted=await signupAuth.handler(new Request(request.url,{method:'POST',headers,body:JSON.stringify(body)})).then(result=>result.ok,()=>false)
        // Recorded for operators only; a failed audit write must not change the answer either.
        await audit('password.reset_requested',resetAccount??null,accepted).catch(()=>undefined)
        return resetRequestAccepted()
      }
      const passwordBucket=path==='/sign-in/email'&&typeof body.email==='string'&&body.email.length<=254?signInBucket(request,config.origin,config.secret,body.email)
        :(path==='/change-password'||path==='/two-factor/enable')&&actorBefore?signedInBucket(config.secret,actorBefore.userId):null
      // The same for every address, with or without an account, so it does not show which ones exist.
      if(passwordBucket&&!await claimPasswordAttempt(pool,passwordBucket))return identityError(429,'PASSWORD_ATTEMPTS',path==='/sign-in/email'?'Too many wrong passwords for this email address in the last day. Set a new one with “Forgot password?”, or try again tomorrow.':'Too many wrong passwords in the last day. Try again tomorrow.')
      const result=await signupAuth.handler(new Request(request.url,{method:'POST',headers,body:JSON.stringify(body)}))
      if(passwordBucket&&(result.ok||result.status===429||result.status>=500))await returnPasswordAttempt(pool,passwordBucket)
      const responseHeaders=new Headers(result.headers); responseHeaders.set('Cache-Control','no-store')
      let data: Record<string,unknown>
      try {data=await result.json() as Record<string,unknown>} catch {return identityError(503,'AUTH_UNAVAILABLE','Authentication could not be completed')}
      if(result.ok&&openSignup){
        const user=data.user as {id?:unknown}|undefined
        const userId=typeof user?.id==='string'?user.id:''
        let recorded=false
        try{recorded=Boolean(userId&&(await pool.query<{ok:boolean}>('SELECT sentinel_identity.record_open_signup($1,$2,$3,$4,$5) AS ok',[userId,openSignup.email,openSignup.workspaceName,TERMS_VERSION,createHash('sha256').update(openSignup.nonce).digest('hex')])).rows[0]?.ok)}catch{recorded=false}
        if(recorded){
          await audit('sign-up.pending_email_verification',userId,true)
          if(mailer)void sendSignupCode(pool,config.secret,mailer,{id:userId,email:openSignup.email})
        }
        // An existing address gets Better Auth's look-alike response with an id that matches no row. A real new
        // row that could not be recorded would never receive a workspace, so remove it rather than strand it.
        else if(userId&&(await pool.query('DELETE FROM sentinel_identity."user" WHERE id=$1 AND NOT "emailVerified"',[userId])).rowCount)return identityError(503,'SIGNUP_UNAVAILABLE','Account setup could not be completed. Try again later.')
        else if(openSignup.tookPlace)await pool.query('SELECT sentinel_identity.release_open_signup_slot()')
        // Set for new and existing addresses alike, so the response does not reveal which it was. It lasts as long as a
        // waiting account, or a code requested later could never be accepted.
        responseHeaders.append('Set-Cookie',`${signupCookieName(config.origin)}=${openSignup.nonce}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax${config.origin.startsWith('https:')?'; Secure':''}`)
      } else if(result.ok&&path==='/sign-up/email'){
        const user=data.user as {id?:unknown}|undefined
        const userId=typeof user?.id==='string'?user.id:''
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():''
        if(!userId||!inviteHash){return identityError(503,'SIGNUP_UNAVAILABLE','Account setup could not be completed. Contact your operator.')}
        // An existing address gets Better Auth's look-alike user whose id matches no row. Answer exactly as for a new
        // account and leave the invitation unused, so the response does not reveal which addresses have accounts.
        if((await pool.query('SELECT 1 FROM sentinel_identity."user" WHERE id=$1',[userId])).rowCount){
          const reserved=(await pool.query<{reserved:boolean}>('SELECT sentinel_identity.reserve_signup_invite($1,$2,$3) AS reserved',[userId,email,inviteHash])).rows[0]?.reserved
          if(!reserved){await pool.query('DELETE FROM sentinel_identity."user" WHERE id=$1',[userId]);return identityError(400,'INVITE_INVALID','This invitation is invalid or expired. Ask your administrator for a new invitation.')}
          const verified=(await pool.query<{emailVerified:boolean}>('SELECT "emailVerified" FROM sentinel_identity."user" WHERE id=$1',[userId])).rows[0]?.emailVerified
          if(verified)await pool.query('SELECT sentinel_identity.redeem_reserved_signup_invite($1,$2)',[userId,email])
          await audit('sign-up.pending_email_verification',userId,true)
        }
      }
      // Same counter and thresholds as Better Auth's sign-in lockout (10 failures, 15 minutes).
      const countMfaFailure=(userId:string)=>pool.query(`UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=COALESCE("failedVerificationCount",0)+1,
          "lockedUntil"=CASE WHEN COALESCE("failedVerificationCount",0)+1>=10 THEN now()+interval '15 minutes' ELSE "lockedUntil" END WHERE "userId"=$1`,[userId])
      if(path==='/two-factor/verify-totp'&&result.ok){
        // Better Auth accepts a TOTP code for its whole window, so a code seen once (over a shoulder, in a proxy log or
        // a phishing relay) would work again. Each code counts once per account. A reused code is a failed attempt: it
        // is checked before the step-up counter reset below, and it never yields a session or MFA assurance.
        const verifiedUser=data.user as {id?:unknown}|undefined
        const totpUser=actorBefore?.userId??(typeof verifiedUser?.id==='string'?verifiedUser.id:'')
        if(!totpUser||!(await pool.query<{ok:boolean}>('SELECT sentinel_identity.claim_totp_code($1,$2) AS ok',[totpUser,typeof body.code==='string'?body.code:''])).rows[0]?.ok){
          if(!actorBefore&&typeof data.token==='string')await pool.query('DELETE FROM sentinel_identity.session WHERE token=$1',[data.token])
          if(totpUser){await countMfaFailure(totpUser);await audit('mfa.code_reused',totpUser,false);await recordAuthFailure(request,totpUser,null)}
          return identityError(401,'AUTH_REJECTED','That code was already used. Wait for the next code in your authenticator, then sign in again.')
        }
      }
      if (verifiesMfa && actorBefore) {
        if (result.ok) await pool.query('UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=0,"lockedUntil"=NULL WHERE "userId"=$1',[actorBefore.userId])
        else if (result.status < 500) await countMfaFailure(actorBefore.userId)
      }
      // 403 is the right password of an account that still waits for confirmation. It is counted like a wrong password, so that
      // neither the answer nor the time it takes shows which of the two it was.
      if ((path === '/sign-in/email' && (result.status === 401 || (result.status === 403 && mailer))) || (verifiesMfa && !result.ok && result.status < 500 && result.status !== 429)) {
        // Not awaited: the write is only made for accounts with a workspace, so waiting for it would show which addresses have one.
        void recordAuthFailure(request, actorBefore?.userId ?? null, path === '/sign-in/email' ? body.email : null)
      }
      if(result.ok && verifiesMfa) {
        const cookieMap=new Map((request.headers.get('cookie')??'').split(';').map(pair=>{const i=pair.indexOf('=');return [pair.slice(0,i).trim(),pair.slice(i+1)] as [string,string]}).filter(([key])=>Boolean(key)))
        for(const cookie of result.headers.getSetCookie()){const pair=cookie.split(';')[0];const i=pair.indexOf('=');cookieMap.set(pair.slice(0,i),pair.slice(i+1))}
        const confirmedHeaders=new Headers(request.headers);confirmedHeaders.delete('x-veycord-workspace-id');confirmedHeaders.set('cookie',[...cookieMap].map(([key,value])=>`${key}=${value}`).join('; '))
        const confirmed=await auth.api.getSession({headers:confirmedHeaders,query:{disableCookieCache:true}})
        if(!confirmed?.user.twoFactorEnabled) return identityError(503,'MFA_UNAVAILABLE','Sign in again to complete verification')
        await pool.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now(),"lastActiveAt"=now() WHERE id=$1',[confirmed.session.id])
        await audit('mfa.verified',confirmed.user.id,true)
        const known=knownBrowserCookie(request,config.origin,config.secret,confirmed.user.email)
        if(known)responseHeaders.append('Set-Cookie',known)
        // Setting up the account and a check inside it are not sign-ins: those have a session already.
        const what=path==='/two-factor/verify-backup-code'?'recovery-code' as const:known&&!actorBefore?'new-browser' as const:null
        if(what&&mailer){
          if(await claimPasswordAttempt(pool,signInChangeBucket(config.secret,confirmed.user.id,what)))void mailer.sendSignInChanged(confirmed.user.email,what).catch(()=>audit('account.notice_email',confirmed.user.id,false))
          else await audit('account.notice_email',confirmed.user.id,false)
        }
      } else if(path==='/change-password') {
        await audit('change-password',actorBefore?.userId??null,result.ok)
        // Not awaited: the password is already changed, and a slow mail service must not make that look uncertain.
        if(result.ok&&actorBefore&&mailer)void mailer.sendPasswordChanged(actorBefore.email).catch(()=>audit('password.changed_email',actorBefore.userId,false))
      } else if(path==='/reset-password') {
        // Successful resets are audited with the account in onPasswordReset; a refused token has no trustworthy owner.
        if(!result.ok)await audit('password.reset',null,false)
      } else if(path!=='/sign-up/email'&&path!=='/confirm-email') { await audit(path.replaceAll('/','.').slice(1),actorBefore?.userId??null,result.ok) }
      // Better Auth checks the password before email confirmation, so only the password holder sees this.
      // Better Auth answers an unconfirmed account's correct password with 403. That status would tell anyone who
      // just signed up with an address whether it already had an account, so sign-in refusals share one answer.
      // The confirmation email is still re-sent, and the message tells a real new user where to look.
      // Without email delivery nobody can self-register, so there is nothing to enumerate and the operator-provisioned user is told why.
      if(path==='/sign-in/email'&&result.status===403&&!mailer)return identityError(403,'EMAIL_NOT_CONFIRMED','This account needs email confirmation, but email delivery is not configured on this installation. Contact the installation administrator.')
      if(path==='/sign-in/email'&&mailer&&(result.status===401||result.status===403))return identityError(401,'AUTH_REJECTED','The email or password was not accepted. If you signed up recently, confirm your email first: we send a new confirmation email unless one was sent in the last 5 minutes.')
      if(!result.ok)return new Response(JSON.stringify({error:{code:'AUTH_REJECTED',message:result.status===429?'Too many attempts. Wait before trying again.':'The credentials or verification code were not accepted.'}}),{status:result.status>=500?503:result.status,headers:responseHeaders})
      // Opaque cookies handle sessions. Never send the raw library token to the browser JSON client.
      delete data.token; delete data.session; delete data.user
      return new Response(JSON.stringify(data),{status:result.status,headers:responseHeaders})
    } catch {reportTrouble('identity.request_failed');return identityError(503,'AUTH_UNAVAILABLE','Authentication is temporarily unavailable. Contact your operator.')}
  }
  async function authorizeMember(request: Request) {
    const url = new URL(request.url)
    // Hono decodes percent-encoded static paths. Reject aliases before evaluating
    // permissions so the authorization policy and router cannot see different routes.
    if (url.pathname.includes('%')) return { response: identityError(400, 'INVALID_REQUEST', 'Use a canonical workspace route') }
    const read = request.method === 'GET' || request.method === 'HEAD'
    const requestedWorkspace = request.headers.get('x-veycord-workspace-id')
    if (requestedWorkspace && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedWorkspace)) {
      return { response: identityError(400, 'INVALID_REQUEST', 'Choose a valid workspace') }
    }
    if (url.origin !== config.origin || (!read && request.headers.get('origin') !== config.origin)) {
      return { response: identityError(403, 'ORIGIN_FORBIDDEN', 'Workspace origin is not allowed') }
    }
    const current = await session(request)
    if (!current) return { response: identityError(401, 'AUTH_REQUIRED', 'Sign in to the private application') }
    if (!current.mfa || !current.role || !current.workspaceId) return { response: identityError(403, 'ACCESS_DENIED', 'Verified MFA and workspace membership are required') }
    return { userId: current.userId, role: current.role, workspaceId: current.workspaceId, installationOwner: current.installationOwner, consumeBudget: (kind: WorkspaceBudgetKind) => consumeWorkspaceBudget(pool, current.workspaceId, current.userId, kind) }
  }
  async function authorize(request: Request) {
    const member = await authorizeMember(request)
    if (member.response) return member
    const url = new URL(request.url)
    const read = request.method === 'GET' || request.method === 'HEAD'
    const path = url.pathname.slice('/api/workspace/v1'.length)
    const caseWrite = (request.method === 'POST' && path === '/cases') || (request.method === 'PATCH' && (CASE_ITEM.test(path) || FINDING_ITEM.test(path)))
    const caseReport = request.method === 'GET' && /^\/cases\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/report$/i.test(path)
    // Command lines can hold personal data, so viewers see the device list but not process activity.
    const endpointProcesses = read && ENDPOINT_PROCESSES.test(path)
    // Everyone may ask about what they can already read. Case activity is for analysts, so a case summary is too.
    const askAi = request.method === 'POST' && (path === '/ai/briefing' || AI_FINDING.test(path) || (member.role === 'analyst' && AI_CASE.test(path)))
    const readAlerts = request.method === 'POST' && (path === '/uptime/alerts/read' || path === '/finding-alerts/read')
    const permitted = member.role === 'admin' || askAi || readAlerts || (read && (WORKSPACE_READ.has(path) || FINDING_STORY.test(path))) || (member.role === 'analyst' && (caseWrite || caseReport || endpointProcesses))
    if (!permitted) {
      // security_audit has an installation-wide cap, so unthrottled denials from one viewer could fill it and block every sign-in audit.
      if (!(await overBudget([{ key: createHash('sha256').update(`workspace-denied-audit\n${member.userId}`).digest('hex'), limit: 1, phase: 'account' }]))) await audit('workspace.denied', member.userId, false)
      return { response: identityError(403, 'ACCESS_DENIED', 'Your workspace role does not allow this action') }
    }
    return member
  }
  async function issueInvitation(request:Request,input:{email:string;role:WorkspaceRole}){
    if(new URL(request.url).origin!==config.origin||request.headers.get('origin')!==config.origin)return null
    const current=await session(request)
    if(!current?.mfa||!current.verifiedAt||Date.now()-current.verifiedAt.getTime()>300000||current.role!=='admin'||!current.workspaceId)return null
    const token=randomBytes(32).toString('base64url')
    const hash=createHash('sha256').update(token).digest('hex')
    let expiry:Date|null|undefined
    try{expiry=(await pool.query<{expires_at:Date|null}>('SELECT sentinel_identity.issue_signup_invite($1,$2,$3,$4,$5) AS expires_at',[current.userId,current.workspaceId,input.email.trim().toLowerCase(),input.role,hash])).rows[0]?.expires_at}
    catch(error){if((error as {hint?:string}).hint!=='invitation_limit')throw error;await audit('signup_invite.limit_reached',current.userId,false);return 'limit' as const}
    if(!expiry)return null
    const name=(await pool.query<{name:string}>('SELECT name FROM sentinel_identity.workspace_directory WHERE workspace_id=$1',[current.workspaceId])).rows[0]?.name??'College workspace'
    await audit('signup_invite.issued',current.userId,true)
    const url=new URL('/account',config.origin);url.hash=new URLSearchParams({invite:token}).toString()
    return {workspaceName:name,workspaceId:current.workspaceId,expiresAt:expiry.toISOString(),signupUrl:url.toString()}
  }
  async function freshAdmin(request: Request) {
    if (new URL(request.url).origin !== config.origin || request.headers.get('origin') !== config.origin) return null
    const current = await session(request)
    return current?.mfa && current.verifiedAt && Date.now() - current.verifiedAt.getTime() <= 300_000 && current.role === 'admin' && current.workspaceId ? { userId: current.userId, workspaceId: current.workspaceId } : null
  }
  /** Email addresses are shown to administrators only; authorize() has already refused everyone else. */
  async function listTeam(request: Request) {
    const current = await session(request)
    if (!current?.mfa || current.role !== 'admin' || !current.workspaceId) return null
    const members = (await pool.query<{ id: string; name: string; email: string; role: WorkspaceRole | 'removed' }>(`SELECT u.id,u.name,u.email,CASE WHEN m.active THEN m.role ELSE 'removed' END AS role FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id
      WHERE m.workspace_id=$1 AND m.left_at IS NULL ORDER BY m.active DESC,u.name,u.id LIMIT 200`, [current.workspaceId])).rows
    const invitations = (await pool.query<{ invited_email: string; invited_role: WorkspaceRole; invite_expires: Date }>('SELECT * FROM sentinel_identity.list_workspace_invites($1,$2)', [current.userId, current.workspaceId])).rows
    return { members: members.map(member => ({ ...member, you: member.id === current.userId })), invitations: invitations.map(item => ({ email: item.invited_email, role: item.invited_role, expiresAt: item.invite_expires.toISOString() })) }
  }
  async function cancelInvitation(request: Request, email: string): Promise<boolean | null> {
    const admin = await freshAdmin(request)
    if (!admin) return null
    return (await pool.query<{ ok: boolean }>('SELECT sentinel_identity.cancel_workspace_invites($1,$2,$3) AS ok', [admin.userId, admin.workspaceId, email.trim().toLowerCase()])).rows[0].ok
  }
  async function changeMember(request: Request, memberId: string, role: WorkspaceRole | 'removed'): Promise<boolean | null> {
    const admin = await freshAdmin(request)
    if (!admin) return null
    return (await pool.query<{ ok: boolean }>('SELECT sentinel_identity.set_workspace_member($1,$2,$3,$4) AS ok', [admin.userId, admin.workspaceId, memberId, role])).rows[0].ok
  }
  async function authorizeFreshWorkspaceAdmin(request: Request): Promise<boolean> {
    return Boolean(await freshAdmin(request))
  }
  const JSON_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
  async function readSmallJson(request: Request, limit: number): Promise<unknown> {
    try { return await readBoundedJson(request, limit, BODY_TIMEOUT_MS) } catch (error) { return error instanceof BodyLimitError ? undefined : null }
  }
  async function submitBugReport(request: Request) {
    const url = new URL(request.url)
    if (request.method !== 'POST') return identityError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed')
    if (url.origin !== config.origin || url.search || request.headers.get('origin') !== config.origin) return identityError(403, 'ORIGIN_FORBIDDEN', 'Use the configured private application origin')
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) return identityError(400, 'INVALID_REQUEST', 'Send the report as JSON')
    const current = await session(request)
    if (!current) return identityError(401, 'AUTH_REQUIRED', 'Sign in to report a bug')
    if (!current.mfa) return identityError(403, 'ACCESS_DENIED', 'Verify your authenticator to report a bug')
    const key = createHash('sha256').update(`bug-report\n${current.userId}`).digest('hex')
    if (await overBudget([{ key, limit: 3, phase: 'account' }])) return identityError(429, 'RATE_LIMITED', 'Wait a minute before sending another report')
    const raw = await readSmallJson(request, 4096)
    if (raw === undefined) return identityError(413, 'BODY_TOO_LARGE', 'The report is too long')
    const parsed = parseBugReport(raw)
    if (!parsed.ok) return identityError(400, parsed.code, parsed.message)
    try {
      const id = (await pool.query<{ id: string | null }>('SELECT sentinel_identity.submit_bug_report($1,$2,$3,$4,$5) AS id', [current.userId, current.workspaceId, parsed.report.page, parsed.report.summary, parsed.report.details])).rows[0]?.id
      if (!id) return identityError(403, 'ACCESS_DENIED', 'Confirm your email address before reporting a bug')
    } catch (error) {
      if ((error as { hint?: string }).hint === 'bug_report_limit') return identityError(429, 'BUG_REPORT_LIMIT', 'You have sent the most reports allowed for now. Try again later.')
      throw error
    }
    await audit('bug_report.submitted', current.userId, true)
    return Response.json({ data: { received: true } }, { status: 201, headers: JSON_HEADERS })
  }
  async function listBugReports(request: Request) {
    const url = new URL(request.url)
    if (!config.installationOwnerId) return identityError(404, 'NOT_FOUND', 'Installation administration is unavailable')
    if (request.method !== 'GET') return identityError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed')
    if (url.origin !== config.origin || url.search) return identityError(400, 'INVALID_REQUEST', 'Use the configured application origin')
    const current = await session(request)
    if (!current) return identityError(401, 'AUTH_REQUIRED', 'Sign in to continue')
    if (!current.installationOwner) return identityError(403, 'ACCESS_DENIED', 'Installation owner access is required')
    if (!current.mfa || !current.verifiedAt || Date.now() - current.verifiedAt.getTime() > 300_000) return identityError(403, 'FRESH_MFA_REQUIRED', 'Verify your authenticator again to read bug reports')
    const key = createHash('sha256').update(`bug-report-list\n${current.userId}`).digest('hex')
    if (await overBudget([{ key, limit: 15, phase: 'account' }])) return identityError(429, 'RATE_LIMITED', 'Wait a minute before refreshing bug reports')
    const rows = (await pool.query<{ id: string; created_at: Date; reporter_name: string | null; reporter_email: string | null; workspace_id: string | null; page: string; summary: string; details: string }>('SELECT * FROM sentinel_identity.list_bug_reports(100)')).rows
    await audit('bug_reports.viewed', current.userId, true)
    return Response.json({ data: rows.map(row => ({ id: row.id, createdAt: row.created_at.toISOString(), reporterName: row.reporter_name, reporterEmail: row.reporter_email, workspaceId: row.workspace_id, page: row.page, summary: row.summary, details: row.details })) }, { headers: JSON_HEADERS })
  }
  /** Refused sign-in attempts by country for the caller's server-verified workspace. The installation owner gets the
   * same workspace scope here, so a workspace view or report never carries other tenants' counts. */
  async function authFailureOrigins(request: Request): Promise<{ scope: 'workspace'; countries: { country: string; failures: number }[] }> {
    const member = await authorizeMember(request)
    if (member.response) throw new Error('Unauthorized attack-origin request')
    const rows = (await pool.query<{ country: string; failures: string }>('SELECT * FROM sentinel_identity.workspace_auth_failure_origins($1,$2,7)', [member.userId, member.workspaceId])).rows
    return { scope: 'workspace', countries: rows.map(row => ({ country: row.country, failures: Number(row.failures) })) }
  }
  async function sendUptimeAlert(alert: UptimeEmail): Promise<{ sent: number; failed: number }> {
    const message = uptimeMessage(alert)
    return message && mailer ? emailAdministrators(alert.workspaceId, email => mailer.sendUptimeAlert(email, message)) : { sent: 0, failed: 0 }
  }
  async function sendFindingAlert(alert: FindingEmail): Promise<{ sent: number; failed: number }> {
    return emailFindingMessage(alert.workspaceId, findingMessage(alert))
  }
  async function emailFindingMessage(workspaceId: string, message: FindingMessage): Promise<{ sent: number; failed: number }> {
    return mailer ? emailAdministrators(workspaceId, email => mailer.sendFindingAlert(email, message)) : { sent: 0, failed: 0 }
  }
  /** Names the workspace, because one person can be an administrator of several. */
  async function sendWeeklyEmail(summary: WeeklyEmail): Promise<{ sent: number; failed: number }> {
    const name = (await pool.query<{ name: string }>('SELECT name FROM sentinel_identity.workspace_directory WHERE workspace_id=$1', [summary.workspaceId])).rows[0]?.name
    return emailFindingMessage(summary.workspaceId, weeklyMessage(summary, name ?? 'your workspace'))
  }
  /** Each person gets a second try, because an alert counts as sent once anyone received it. */
  async function emailAdministrators(workspaceId: string, deliver: (email: string) => Promise<void>): Promise<{ sent: number; failed: number }> {
    const people = (await pool.query<{ email: string }>(`SELECT u.email FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id
      WHERE m.workspace_id=$1 AND m.active AND m.role='admin' AND u."emailVerified" ORDER BY u.id LIMIT 25`, [workspaceId])).rows
    const results = await Promise.allSettled(people.map(async person => {
      try { await deliver(person.email) } catch { await new Promise(resolve => setTimeout(resolve, 1000)); await deliver(person.email) }
    }))
    const sent = results.filter(result => result.status === 'fulfilled').length
    return { sent, failed: results.length - sent }
  }
  return {handle,sendUptimeAlert,sendFindingAlert,sendWeeklyEmail,emailFindingMessage,authorize,authorizeMember,issueInvitation,listTeam,cancelInvitation,changeMember,authorizeFreshWorkspaceAdmin,submitBugReport,listBugReports,authFailureOrigins,close:()=>pool.end()}
}
