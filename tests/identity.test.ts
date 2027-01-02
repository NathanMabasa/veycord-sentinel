import { createEmailVerificationToken } from 'better-auth/api'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { readFile, stat, writeFile } from 'node:fs/promises'

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { createGateway } from '../server/gateway.js'
import { createIdentityService } from '../server/identity/service.js'
import { identityConfig, identityPoolOptions } from '../server/identity/config.js'
import { identityFixture, freePort } from './helpers/identity-fixture.js'
import { collectorTokenHash } from '../server/collector-contract.js'
// Fixture-only RFC6238 generator; the application delegates verification to Better Auth.
function totp(secret:string){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=''
  for(const char of secret.toUpperCase().replace(/=+$/,''))bits+=alphabet.indexOf(char).toString(2).padStart(5,'0')
  const bytes=[];for(let i=0;i+8<=bits.length;i+=8)bytes.push(parseInt(bits.slice(i,i+8),2))
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)))
  const digest=createHmac('sha1',Buffer.from(bytes)).update(counter).digest();const offset=digest[19]&15
  return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0')
}
test('private identity integration: MFA, recovery, revocation, roles, expiry and attributed audit', {timeout:180000}, async t=>{
  try{await execFile('initdb',['--version']);await execFile('pg_ctl',['--version'])}catch{
    if(process.env.CI||process.env.GITHUB_ACTIONS)throw new Error('PostgreSQL binaries required in CI')
    t.skip('PostgreSQL binaries unavailable; identity integration not exercised');return
  }
  const fixture=await identityFixture();const {admin,env,operator}=fixture;const origin=env.SENTINEL_AUTH_ORIGIN
  const gateway=createGateway(env)
  // Each scenario starts with fresh limiter state in this disposable test database.
  // Clearing used authenticator codes stands in for waiting for the next 30-second step, as budgets do for the next minute.
  const resetBudgets=()=>admin.query('TRUNCATE sentinel_identity."rateLimit",sentinel_identity.request_budget,sentinel_identity.totp_codes_used')
  // Budgets are per database-clock minute, so a test that counts to a limit must not straddle a minute boundary.
  const freshMinute=async()=>{const left=Number((await admin.query("SELECT extract(epoch FROM date_trunc('minute',now())+interval '1 minute'-now()) AS left")).rows[0].left);if(left<20)await new Promise(resolve=>setTimeout(resolve,left*1000+250))}
  t.beforeEach(async()=>{await resetBudgets();await admin.query('TRUNCATE sentinel_identity.workspace_budget')})
  class Client {
    cookies=new Map<string,string>()
    constructor(private readonly target = gateway) {}
    async request(path:string,body?:unknown,headers:Record<string,string>={},method=body===undefined?'GET':'POST'){
      const response=await this.target.fetch(new Request(origin+path,{method,headers:{cookie:[...this.cookies].map(([k,v])=>`${k}=${v}`).join('; '),...(body===undefined?{}:{origin,'content-type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)}))
      for(const cookie of response.headers.getSetCookie()){const pair=cookie.split(';')[0];const i=pair.indexOf('=');const name=pair.slice(0,i),value=pair.slice(i+1);if(value)this.cookies.set(name,value);else this.cookies.delete(name)}
      return response
    }
  }
  const users:Record<string,{email:string;password:string;id:string;secret:string;codes:string[];client:Client}>={}
  async function signIn(role:string){await resetBudgets();const user=users[role];const client=new Client();const login=await client.request('/api/auth/sign-in/email',{email:user.email,password:user.password,trustDevice:true});assert.equal(login.status,200);assert.equal((await login.json()).twoFactorRedirect,true);assert.equal((await client.request('/api/workspace/v1/summary')).status,401);assert.equal((await client.request('/api/auth/two-factor/verify-totp',{code:totp(user.secret),trustDevice:true})).status,200);return client}
  try {
    await t.test('identity schema upgrades from version one, is idempotent and rejects unknown versions',async()=>{
      await admin.query('DROP FUNCTION IF EXISTS sentinel_identity.signup_invite_valid(text,text);DROP FUNCTION IF EXISTS sentinel_identity.redeem_signup_invite(text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.issue_signup_invite(text,uuid,text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.reserve_signup_invite(text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.redeem_reserved_signup_invite(text,text);DROP FUNCTION IF EXISTS sentinel_identity.claim_open_signup_slot(integer);DROP FUNCTION IF EXISTS sentinel_identity.release_open_signup_slot();DROP FUNCTION IF EXISTS sentinel_identity.release_unconfirmed_open_signup(text);DROP FUNCTION IF EXISTS sentinel_identity.open_signup_confirmation_allowed(text,text);DROP FUNCTION IF EXISTS sentinel_identity.claim_verification_send(text);DROP FUNCTION IF EXISTS sentinel_identity.claim_password_reset_send(text);DROP FUNCTION IF EXISTS sentinel_identity.record_open_signup(text,text,text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.provision_open_signup_workspace(text,text);DROP FUNCTION IF EXISTS sentinel_identity.purge_expired_open_signups();DROP FUNCTION IF EXISTS sentinel_identity.claim_existing_account_notice(text);DROP TABLE IF EXISTS sentinel_identity.open_signups,sentinel_identity.open_signup_daily,sentinel_identity.existing_account_notices,sentinel_identity.verification_sends,sentinel_identity.password_reset_sends,sentinel_identity.totp_codes_used;DROP FUNCTION IF EXISTS sentinel_identity.claim_totp_code(text,text);DROP FUNCTION IF EXISTS sentinel_identity.purge_identity_retention();DROP FUNCTION IF EXISTS sentinel_identity.record_auth_failure(text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.workspace_auth_failure_origins(text,uuid,integer);DROP FUNCTION IF EXISTS sentinel_identity.installation_auth_failure_origins(integer);DROP FUNCTION IF EXISTS sentinel_identity.submit_bug_report(text,uuid,text,text,text);DROP FUNCTION IF EXISTS sentinel_identity.list_bug_reports(integer);DROP FUNCTION IF EXISTS sentinel_identity.purge_dashboard_retention();DROP TABLE IF EXISTS sentinel_identity.auth_failure_origins,sentinel_identity.bug_reports;DROP TABLE IF EXISTS sentinel_identity.signup_invites CASCADE;DROP TABLE IF EXISTS sentinel_identity.workspace_directory CASCADE;DROP TABLE sentinel_identity.workspace_budget');await admin.query('DELETE FROM sentinel_identity.schema_version WHERE version>1')
      await assert.rejects(createIdentityService(identityConfig(env)!),/runtime privileges/)
      await fixture.setup();await fixture.setup()
      assert.deepEqual((await admin.query('SELECT version FROM sentinel_identity.schema_version ORDER BY version')).rows.map(r=>r.version),[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18])
      await admin.query('INSERT INTO sentinel_identity.schema_version VALUES (19)')
      try{await assert.rejects(fixture.setup());await assert.rejects(createIdentityService(identityConfig(env)!),/runtime privileges/)}finally{await admin.query('DELETE FROM sentinel_identity.schema_version WHERE version=19')}
    })
    await t.test('anonymous, alternative routes, origin, content type and body bounds fail closed',async()=>{
      const client=new Client();assert.equal((await client.request('/api/workspace/v1/summary')).status,401)
      const beforeUsers=(await admin.query('SELECT count(*) FROM sentinel_identity."user"')).rows[0].count
      assert.equal((await client.request('/api/auth/sign-up/email',{email:'no-invite@example.test',password:'a-long-password-for-test',name:'No Invite'})).status,503,'signup fails closed until email confirmation and Turnstile are configured')
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity."user"')).rows[0].count,beforeUsers)
      assert.equal((await admin.query("SELECT count(*) FROM sentinel_identity.security_audit WHERE action='sign-up.email' AND success=false")).rows[0].count,'0')
      for(const path of ['/sign-in/social','/sign-in/magic-link','/two-factor/disable','/get-session','/two-factor/send-otp'])assert.equal((await client.request('/api/auth'+path,{})).status,404)
      assert.equal((await client.request('/api/auth/sign-in/email',{}, {origin:'https://foreign.example'})).status,403)
      assert.equal((await client.request('/api/auth/sign-in/email',{}, {origin:''})).status,403)
      assert.equal((await client.request('/api/auth/sign-in/email',{}, {'content-type':'text/plain'})).status,403)
      assert.equal((await client.request('/api/auth/sign-in/email',{padding:'x'.repeat(8192)})).status,413)
      assert.equal((await client.request('/api/auth/sign-in/email?redirect=elsewhere',{})).status,400)
      assert.equal((await client.request('/api/workspace/v1/summary',undefined,{authorization:`Bearer ${env.SENTINEL_API_TOKEN}`})).status,401)
      assert.equal((await gateway.fetch(new Request('https://foreign.example/api/session/v1'))).status,400)
    })
    for(const role of ['admin','analyst','viewer'])await t.test(`${role}: password-only is denied; enrollment establishes server MFA assurance`,async()=>{
      const email=`${role}@example.test`;const password=randomBytes(24).toString('base64url');await operator('provision',{email,password,name:`Synthetic ${role}`,role})
      const id=(await admin.query('SELECT id FROM sentinel_identity."user" WHERE email=$1',[email])).rows[0].id as string
      const client=new Client();const login=await client.request('/api/auth/sign-in/email',{email,password,mfaVerifiedAt:new Date().toISOString(),twoFactorEnabled:true})
      assert.equal(login.status,200);assert.equal(login.headers.get('cache-control'),'no-store');assert.ok(!('token' in await login.json()))
      assert.equal((await client.request('/api/workspace/v1/summary')).status,403)
      // Changing the profile flag alone cannot elevate this existing session.
      await admin.query('UPDATE sentinel_identity."user" SET "twoFactorEnabled"=true WHERE id=$1',[id]);assert.equal((await client.request('/api/workspace/v1/summary')).status,403)
      await admin.query('UPDATE sentinel_identity."user" SET "twoFactorEnabled"=false WHERE id=$1',[id])
      const enabled=await client.request('/api/auth/two-factor/enable',{password,method:'otp'});assert.equal(enabled.status,200)
      const setup=await enabled.json();assert.equal(setup.method,'totp');const secret=new URL(setup.totpURI).searchParams.get('secret')!;assert.ok(secret)
      assert.equal((await client.request('/api/workspace/v1/summary')).status,403)
      const verified=await client.request('/api/auth/two-factor/verify-totp',{code:totp(secret)});assert.equal(verified.status,200)
      assert.ok(verified.headers.getSetCookie().some(cookie=>/session_token=/.test(cookie)&&/HttpOnly/i.test(cookie)&&/SameSite=Lax/i.test(cookie)))
      assert.equal((await client.request('/api/workspace/v1/summary')).status,200)
      assert.equal((await client.request('/api/workspace/v1/endpoints')).status,200)
      // 404 means the role passed and the device is unknown; viewers never reach process activity.
      assert.equal((await client.request('/api/workspace/v1/endpoints/11111111-1111-4111-8111-111111111111/processes')).status,role==='viewer'?403:404)
      if(role!=='admin')assert.equal((await client.request('/api/workspace/v1/endpoints/11111111-1111-4111-8111-111111111111/revoke',{})).status,403)
      const metadata=await (await client.request('/api/session/v1')).json();assert.equal(metadata.data.role,role);assert.equal(metadata.data.mfa,true);assert.ok(!JSON.stringify(metadata).includes('token'))
      users[role]={email,password,id,secret,codes:setup.backupCodes,client}
    })
    await t.test('offline operator can verify a specifically approved owner email without opening signup',async()=>{
      const email='offline-verified-owner@example.test',password=randomBytes(24).toString('base64url')
      await operator('provision',{email,password,name:'Synthetic verified owner',role:'viewer'})
      await admin.query('UPDATE sentinel_identity."user" SET "emailVerified"=false WHERE email=$1',[email])
      await resetBudgets()
      const blocked=await new Client().request('/api/auth/sign-in/email',{email,password})
      assert.equal(blocked.status,403)
      assert.match((await blocked.json()).error.message,/email delivery is not configured/)
      await operator('verify-email',{email})
      assert.equal((await admin.query('SELECT "emailVerified" FROM sentinel_identity."user" WHERE email=$1',[email])).rows[0].emailVerified,true)
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.session s JOIN sentinel_identity."user" u ON u.id=s."userId" WHERE u.email=$1',[email])).rows[0].count,'0','verification revokes any existing session')
      assert.ok((await admin.query("SELECT 1 FROM sentinel_identity.security_audit a JOIN sentinel_identity.\"user\" u ON u.id=a.user_id WHERE a.action='operator.verify-email' AND a.success=true AND u.email=$1",[email])).rowCount)
      await resetBudgets()
      assert.equal((await new Client().request('/api/auth/sign-in/email',{email,password})).status,200)
    })
    await t.test('offline owner access requires verified email, grants the configured workspace and revokes sessions',async()=>{
      const email='offline-owner-access@example.test',password=randomBytes(24).toString('base64url')
      await operator('provision',{email,password,name:'Synthetic workspace owner',role:'viewer'})
      const userId=(await admin.query('SELECT id FROM sentinel_identity."user" WHERE email=$1',[email])).rows[0].id as string
      await admin.query('DELETE FROM sentinel_identity.memberships WHERE user_id=$1',[userId])
      await admin.query('UPDATE sentinel_identity."user" SET "emailVerified"=false WHERE id=$1',[userId])
      await assert.rejects(operator('grant-owner-access',{email}),/Identity action failed/)
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.memberships WHERE user_id=$1',[userId])).rows[0].count,'0','an unverified account cannot be granted workspace access')
      await operator('verify-email',{email})
      const client=new Client();assert.equal((await client.request('/api/auth/sign-in/email',{email,password})).status,200)
      await operator('grant-owner-access',{email})
      const membership=(await admin.query('SELECT role,active FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2',[userId,fixture.workspaceId])).rows[0]
      assert.deepEqual(membership,{role:'admin',active:true})
      assert.equal((await client.request('/api/workspace/v1/summary')).status,401,'owner access changes revoke the old session')
      assert.ok((await admin.query("SELECT 1 FROM sentinel_identity.security_audit WHERE action='operator.owner_access_granted' AND user_id=$1 AND success=true",[userId])).rowCount)
      await admin.query('DELETE FROM sentinel_identity."user" WHERE id=$1',[userId])
    })
    await t.test('workspace selection is membership-checked and scopes PostgreSQL RLS per request',async()=>{
      const alternate=randomUUID()
      await admin.query('INSERT INTO public.workspaces(id,name) VALUES ($1,$2)',[alternate,'Second synthetic college'])
      await admin.query("INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES ($1,$2,'admin')",[users.admin.id,alternate])
      for(let i=0;i<2;i++)await admin.query("INSERT INTO public.events(id,workspace_id,event_id,timestamp,event,source,host,severity,quota_bytes) VALUES ($1,$2,$3,now(),$4,'synthetic-check','college-host','low',1)",[randomUUID(),alternate,`alternate-${i}`,`Synthetic tenant check ${i}`])
      const chosen=await users.admin.client.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':alternate})
      assert.equal(chosen.status,200)
      assert.equal((await chosen.json()).data.eventCount,2)
      const defaultView=await users.admin.client.request('/api/workspace/v1/summary')
      assert.equal(defaultView.status,200)
      assert.notEqual((await defaultView.json()).data.eventCount,2)
      const outsider=await users.viewer.client.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':alternate})
      assert.equal(outsider.status,403)
      const unknownFinding=`/api/workspace/v1/findings/${randomUUID()}`
      assert.equal((await users.viewer.client.request(unknownFinding,{status:'resolved'},{},'PATCH')).status,403,'viewers cannot triage findings')
      assert.equal((await users.analyst.client.request(unknownFinding,{status:'resolved'},{},'PATCH')).status,404,'analysts reach the triage route')
      assert.equal((await users.admin.client.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':'not-a-uuid'})).status,400)
      const collectorToken='vsc_'+randomBytes(32).toString('base64url')
      await admin.query("INSERT INTO public.collector_credentials(id,workspace_id,source,token_hash,expires_at) VALUES($1,$2,'college-app',$3,now()+interval '1 day')",[randomUUID(),alternate,collectorTokenHash(collectorToken)])
      const collectorGateway=createGateway({...env,SENTINEL_COLLECTOR_ENABLED:'true'})
      const ingest=await collectorGateway.fetch(new Request(origin+'/api/collector/v1/events',{method:'POST',headers:{authorization:`Bearer ${collectorToken}`,'content-type':'application/json'},body:JSON.stringify({events:[{eventId:'tenant-collector-1',timestamp:new Date().toISOString(),event:'Synthetic college app sign-in',source:'college-app',host:'web-01',severity:'low'}]})}))
      assert.equal(ingest.status,202)
      assert.equal((await admin.query('SELECT count(*) FROM public.events WHERE workspace_id=$1 AND source=$2',[alternate,'college-app'])).rows[0].count,'1')
      await collectorGateway.close()
    })
    await t.test('email-bound one-time invitation creates an isolated college account and requires MFA',async()=>{
      const email='invitee@college.example.test',password=randomBytes(24).toString('base64url'),inviteInput=join(fixture.temp,'college-invite-input.json'),inviteOutput=join(fixture.temp,'college-invite-output.json')
      await writeFile(inviteInput,JSON.stringify({workspaceName:'Invitation-only college',email}),{mode:0o600})
      const issued=await new Promise<{stdout:string}>((resolve,reject)=>execFile(process.execPath,['--import','tsx','db/identity/invite.ts'],{env:{...env,SENTINEL_INVITE_FILE:inviteInput,SENTINEL_INVITE_OUTPUT:inviteOutput}},(error,stdout)=>error?reject(error):resolve({stdout})))
      const invitation=JSON.parse(await readFile(inviteOutput,'utf8')) as {signupUrl:string;expiresAt:string}
      assert.ok(!issued.stdout.includes(new URL(invitation.signupUrl).hash.slice(1)))
      assert.equal((await stat(inviteOutput)).mode&0o777,0o600)
      const inviteUrl=new URL(invitation.signupUrl),token=new URLSearchParams(inviteUrl.hash.slice(1)).get('invite')!
      assert.equal(inviteUrl.search,'')
      const workspace=(await admin.query('SELECT workspace_id FROM sentinel_identity.workspace_directory WHERE name=$1',['Invitation-only college'])).rows[0].workspace_id as string
      assert.ok(Date.parse(invitation.expiresAt)>Date.now())
      // Synthetic Cloudflare settings; the stubbed fetch below keeps every outbound call in-process.
      const signupGateway=createGateway({...env,SENTINEL_TURNSTILE_SITE_KEY:'synthetic_site_key_000000',SENTINEL_TURNSTILE_SECRET:'synthetic_turnstile_secret_000',SENTINEL_CLOUDFLARE_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',SENTINEL_CLOUDFLARE_EMAIL_TOKEN:'synthetic-email-token-0000000',SENTINEL_EMAIL_FROM:'accounts@veycordsentinel.com'})
      const mail:{to:string;text:string}[]=[];const realFetch=globalThis.fetch
      globalThis.fetch=async(input,init)=>{
        const target=input instanceof Request?input.url:String(input)
        if(target==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){const response=new URLSearchParams(String(init?.body)).get('response');return Response.json({success:response==='synthetic-pass'||response==='synthetic-reset-pass',hostname:new URL(origin).hostname,action:response==='synthetic-pass'?'signup':'password-reset'})}
        if(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/email\/sending\/send$/.test(target)){const message=JSON.parse(String(init?.body)) as {to:string;text:string};mail.push(message);return Response.json({success:true,result:{delivered:[message.to]}})}
        throw new Error('Unexpected outbound request in identity test')
      }
      async function confirmationToken(address:string){
        for(let attempt=0;attempt<50;attempt++){const message=[...mail].reverse().find(item=>item.to===address);if(message){const link=new URL(message.text.match(/https?:\/\/\S+/)![0]);return new URLSearchParams(link.hash.slice(1)).get('confirm-email')!}await new Promise(resolve=>setTimeout(resolve,20))}
        throw new Error('No confirmation email was sent')
      }
      const membershipCount=async(address:string)=>(await admin.query('SELECT count(*) FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE u.email=$1',[address])).rows[0].count
      try {
        assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity."user" u JOIN sentinel_identity.memberships m ON m.user_id=u.id WHERE NOT u."emailVerified"')).rows[0].count,'0','provisioned members must not be locked out by mandatory email confirmation')
        const client=new Client(signupGateway)
        const usersBeforeInvalidAttempt=(await admin.query('SELECT count(*) FROM sentinel_identity."user"')).rows[0].count
        assert.equal((await client.request('/api/auth/sign-up/email',{inviteToken:token,email,name:'Synthetic colleague',password})).status,400,'a missing security check is rejected')
        assert.equal((await client.request('/api/auth/sign-up/email',{inviteToken:token,email,name:'Synthetic colleague',password,turnstileToken:'synthetic-fail'})).status,400,'a failed security check is rejected')
        const wrong=await client.request('/api/auth/sign-up/email',{inviteToken:token,email:'other@college.example.test',name:'Synthetic colleague',password,turnstileToken:'synthetic-pass'})
        assert.equal(wrong.status,400)
        assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity."user"')).rows[0].count,usersBeforeInvalidAttempt)
        assert.equal((await admin.query("SELECT count(*) FROM sentinel_identity.security_audit WHERE action='sign-up.email' AND success=false")).rows[0].count,'0')
        const badName=await client.request('/api/auth/sign-up/email',{inviteToken:token,email,name:'Visit\nhttps://phish.example',turnstileToken:'synthetic-pass'})
        assert.equal(badName.status,400,'names with control characters are refused');assert.equal((await badName.json()).error.code,'SIGNUP_INVALID')
        assert.equal((await client.request('/api/auth/sign-up/email',{inviteToken:token,email,name:'Synthetic \u202egnp.exe',turnstileToken:'synthetic-pass'})).status,400,'names that reorder the text around them are refused')
        assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity."user"')).rows[0].count,usersBeforeInvalidAttempt)
        const created=await client.request('/api/auth/sign-up/email',{inviteToken:token,email,name:'Synthetic colleague',turnstileToken:'synthetic-pass'})
        assert.equal(created.status,200)
        assert.equal(await membershipCount(email),'0','no workspace access before the address is confirmed')
        const unconfirmed=await client.request('/api/auth/sign-in/email',{email,password})
        assert.equal(unconfirmed.status,401,'unconfirmed accounts cannot sign in')
        const wrongPassword=await new Client(signupGateway).request('/api/auth/sign-in/email',{email,password:'not-the-password-value'})
        assert.deepEqual(await unconfirmed.json(),await wrongPassword.json(),'an unconfirmed account is indistinguishable from a wrong password')
        const confirmation=await confirmationToken(email)
        const forged=confirmation.split('.').map((part,index)=>index===2?part.split('').reverse().join(''):part).join('.')
        assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:forged,newPassword:password})).status,400,'a tampered token is never reported as confirmed')
        assert.equal((await (await new Client(signupGateway).request('/api/auth/confirm-email',{token:forged})).json()).error.code,'EMAIL_CONFIRMATION_INVALID','a tampered token does not reveal that a password is needed')
        assert.equal(await membershipCount(email),'0')
        assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:confirmation,newPassword:password})).status,200,'an invited person can confirm on another device')
        const id=(await admin.query('SELECT id FROM sentinel_identity."user" WHERE email=$1',[email])).rows[0].id as string
        assert.equal((await admin.query('SELECT role FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2',[id,workspace])).rows[0].role,'admin')
        const login=await client.request('/api/auth/sign-in/email',{email,password})
        assert.equal(login.status,200)
        assert.equal((await client.request('/api/workspace/v1/summary')).status,403)
        assert.equal((await client.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':workspace})).status,403)
        const enabled=await client.request('/api/auth/two-factor/enable',{password,method:'totp'})
        assert.equal(enabled.status,200)
        const setup=await enabled.json();const secret=new URL(setup.totpURI).searchParams.get('secret')!
        assert.equal((await client.request('/api/auth/two-factor/verify-totp',{code:totp(secret)})).status,200)
        assert.equal((await client.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':workspace})).status,200)
        const session=await (await client.request('/api/session/v1',undefined,{'x-veycord-workspace-id':workspace})).json()
        assert.equal(session.data.workspaces[0].workspaceName,'Invitation-only college')
        const adminInvite=await client.request('/api/workspace/v1/invitations',{email:'analyst@college.example.test',role:'analyst'},{'x-veycord-workspace-id':workspace})
        assert.equal(adminInvite.status,201)
        const adminInviteBody=await adminInvite.json() as {data:{workspaceId:string;signupUrl:string}}
        assert.equal(adminInviteBody.data.workspaceId,workspace)
        const colleagueUrl=new URL(adminInviteBody.data.signupUrl),colleagueToken=new URLSearchParams(colleagueUrl.hash.slice(1)).get('invite')!
        const colleague=new Client(signupGateway)
        const colleagueSignup=await colleague.request('/api/auth/sign-up/email',{inviteToken:colleagueToken,email:'analyst@college.example.test',name:'Synthetic analyst',password:randomBytes(24).toString('base64url'),turnstileToken:'synthetic-pass'})
        assert.equal(colleagueSignup.status,200)
        assert.equal(await membershipCount('analyst@college.example.test'),'0')
        assert.equal((await colleague.request('/api/auth/confirm-email',{token:await confirmationToken('analyst@college.example.test'),newPassword:randomBytes(24).toString('base64url')})).status,200)
        assert.equal((await admin.query('SELECT m.role FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE u.email=$1 AND m.workspace_id=$2',['analyst@college.example.test',workspace])).rows[0].role,'analyst')
        assert.equal((await users.viewer.client.request('/api/workspace/v1/invitations',{email:'no@college.example.test',role:'viewer'},{'x-veycord-workspace-id':workspace})).status,403)
        const inviteFor=async(address:string)=>{
          const issuedInvite=await client.request('/api/workspace/v1/invitations',{email:address,role:'viewer'},{'x-veycord-workspace-id':workspace})
          assert.equal(issuedInvite.status,201)
          return new URLSearchParams(new URL(((await issuedInvite.json()) as {data:{signupUrl:string}}).data.signupUrl).hash.slice(1)).get('invite')!
        }
        // The person who signs up through an invitation may not own the invited address, so the address owner's
        // confirmation must never activate a password someone else chose.
        const claimedAddress='claimed@college.example.test',signupPassword=randomBytes(24).toString('base64url')
        const claimedToken=await inviteFor(claimedAddress)
        await resetBudgets()
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken:claimedToken,email:claimedAddress,name:'Synthetic invitee',password:signupPassword,turnstileToken:'synthetic-pass'})).status,200)
        const claimedLink=await confirmationToken(claimedAddress),addressOwner=new Client(signupGateway)
        const undecided=await addressOwner.request('/api/auth/confirm-email',{token:claimedLink})
        const undecidedError=(await undecided.json()).error
        assert.equal(undecided.status,400);assert.equal(undecidedError.code,'PASSWORD_REQUIRED')
        assert.deepEqual(undecidedError.invitation,{workspace:'Invitation-only college',invitedBy:email},'the person who confirms sees what they are joining and who asked')
        assert.equal((await addressOwner.request('/api/auth/confirm-email',{token:claimedLink,newPassword:'too-short'})).status,400)
        assert.equal((await admin.query('SELECT "emailVerified" FROM sentinel_identity."user" WHERE email=$1',[claimedAddress])).rows[0].emailVerified,false,'nothing is confirmed until a password is chosen')
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-in/email',{email:claimedAddress,password:signupPassword})).status,401,'the password sent at sign-up never works')
        const ownerPassword=randomBytes(24).toString('base64url')
        assert.equal((await addressOwner.request('/api/auth/confirm-email',{token:claimedLink,newPassword:ownerPassword})).status,200)
        assert.equal(await membershipCount(claimedAddress),'1')
        // Two uses of one link at once: exactly one password is saved, and it is the one reported as saved.
        const racedAddress='raced@college.example.test',racedToken=await inviteFor(racedAddress);await resetBudgets()
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken:racedToken,email:racedAddress,name:'Synthetic racer',turnstileToken:'synthetic-pass'})).status,200)
        const racedLink=await confirmationToken(racedAddress),choices=[randomBytes(24).toString('base64url'),randomBytes(24).toString('base64url')]
        assert.equal((await new Client().request('/api/auth/confirm-email',{token:racedLink,newPassword:choices[0]})).status,503,'nothing is confirmed without email delivery')
        const raced=await Promise.all(choices.map(newPassword=>new Client(signupGateway).request('/api/auth/confirm-email',{token:racedLink,newPassword})))
        assert.equal(raced.filter(response=>response.status===200).length,1)
        for(const [index,response] of raced.entries())assert.equal((await new Client(signupGateway).request('/api/auth/sign-in/email',{email:racedAddress,password:choices[index]})).status,response.status===200?200:401)
        // Migration 012 clears passwords that were chosen before confirmation, and only those.
        const legacyAddress='legacy@college.example.test',legacyToken=await inviteFor(legacyAddress);await resetBudgets()
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken:legacyToken,email:legacyAddress,name:'Synthetic legacy',turnstileToken:'synthetic-pass'})).status,200)
        const passwordsSet=async(address:string)=>(await admin.query('SELECT count(a.password) FROM sentinel_identity.account a JOIN sentinel_identity."user" u ON u.id=a."userId" WHERE u.email=$1',[address])).rows[0].count
        assert.equal(await passwordsSet(legacyAddress),'1')
        const migrator=await admin.connect()
        try{await migrator.query('BEGIN');await migrator.query('SET LOCAL search_path=sentinel_identity');await migrator.query(await readFile('db/identity/012_invited_confirmation.sql','utf8'));await migrator.query('COMMIT')}finally{migrator.release()}
        assert.equal(await passwordsSet(legacyAddress),'0');assert.equal(await passwordsSet(racedAddress),'1')
        assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:await confirmationToken(legacyAddress),newPassword:ownerPassword})).status,200)
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-in/email',{email:legacyAddress,password:ownerPassword})).status,200)
        await resetBudgets()
        // An invited person whose link expired can ask for another; nobody knows the password set at sign-up.
        const lateAddress='late@college.example.test',lateToken=await inviteFor(lateAddress);await resetBudgets()
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken:lateToken,email:lateAddress,name:'Synthetic latecomer',turnstileToken:'synthetic-pass'})).status,200)
        await confirmationToken(lateAddress)
        await admin.query("UPDATE sentinel_identity.verification_sends SET last_sent_at=last_sent_at-interval '6 minutes'")
        const mailsBefore=mail.filter(item=>item.to===lateAddress).length
        assert.equal((await new Client(signupGateway).request('/api/auth/send-verification-email',{email:lateAddress,turnstileToken:'synthetic-pass'})).status,200)
        for(let attempt=0;attempt<50&&mail.filter(item=>item.to===lateAddress).length===mailsBefore;attempt++)await new Promise(resolve=>setTimeout(resolve,20))
        assert.equal(mail.filter(item=>item.to===lateAddress).length,mailsBefore+1)
        assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:await confirmationToken(lateAddress),newPassword:ownerPassword})).status,200)
        assert.equal(await membershipCount(lateAddress),'1')
        // A link that was already used cannot set the password again.
        const reused=await new Client(signupGateway).request('/api/auth/confirm-email',{token:claimedLink,newPassword:signupPassword})
        assert.equal(reused.status,409);assert.equal((await reused.json()).error.code,'ALREADY_CONFIRMED','a password that was not saved is never reported as saved')
        await resetBudgets()
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-in/email',{email:claimedAddress,password:signupPassword})).status,401,'the password sent at sign-up never works')
        assert.equal((await new Client(signupGateway).request('/api/auth/sign-in/email',{email:claimedAddress,password:ownerPassword})).status,200,'the person who confirmed signs in with their own password')
        // Declining frees the address and ends the invitation, and cancelling an invitation does the same.
        const accounts=async(address:string)=>Number((await admin.query('SELECT count(*) FROM sentinel_identity."user" WHERE email=$1',[address])).rows[0].count)
        for(const [address,end] of [['declined@college.example.test','decline'],['cancelled@college.example.test','cancel']] as const){
          await resetBudgets()
          const inviteToken=await inviteFor(address)
          assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken,email:address,name:'Synthetic invitee',turnstileToken:'synthetic-pass'})).status,200)
          const link=await confirmationToken(address);assert.equal(await accounts(address),1)
          if(end==='cancel')assert.equal((await client.request('/api/workspace/v1/team/invitations/cancel',{email:address},{'x-veycord-workspace-id':workspace})).status,200)
          else{const declined=await new Client(signupGateway).request('/api/auth/confirm-email',{token:link,decline:true});assert.equal(declined.status,200);assert.deepEqual(await declined.json(),{data:{declined:true}})}
          assert.equal(await accounts(address),0,`${end} removes the unconfirmed account`)
          assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:link,newPassword:ownerPassword})).status,400)
          assert.equal((await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken,email:address,name:'Synthetic invitee',turnstileToken:'synthetic-pass'})).status,400,'the invitation has ended')
        }
        assert.equal((await new Client(signupGateway).request('/api/auth/confirm-email',{token:claimedLink,decline:true})).status,400);assert.equal(await accounts(claimedAddress),1,'a confirmed account cannot be declined away')
        // One workspace cannot send confirmation emails to strangers all day.
        await admin.query('INSERT INTO sentinel_identity.invited_signup_daily VALUES ((now() AT TIME ZONE \'UTC\')::date,$1,30) ON CONFLICT(day,workspace_id) DO UPDATE SET attempts=30',[workspace]);await resetBudgets()
        const overAddress='over@college.example.test',overToken=await inviteFor(overAddress);await resetBudgets()
        const over=await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken:overToken,email:overAddress,name:'Synthetic invitee',turnstileToken:'synthetic-pass'})
        assert.equal(over.status,429);assert.equal((await over.json()).error.code,'SIGNUP_LIMIT_REACHED');assert.equal(await accounts(overAddress),0)
        // Using one link again and again counts once, so its holder cannot use up the day for the team.
        await admin.query('TRUNCATE sentinel_identity.invited_signup_daily')
        const overHash=createHash('sha256').update(overToken).digest('hex')
        for(let index=0;index<35;index++)assert.equal((await admin.query('SELECT sentinel_identity.claim_invited_signup($1) AS ok',[overHash])).rows[0].ok,true)
        assert.equal((await admin.query('SELECT attempts FROM sentinel_identity.invited_signup_daily WHERE workspace_id=$1',[workspace])).rows[0].attempts,1)
        await admin.query('TRUNCATE sentinel_identity.invited_signup_daily,sentinel_identity.workspace_budget');await resetBudgets()
        const newAddress='new-colleague@college.example.test',existingToken=await inviteFor(users.viewer.email),newToken=await inviteFor(newAddress)
        const signUpWith=async(inviteToken:string,address:string)=>{const response=await new Client(signupGateway).request('/api/auth/sign-up/email',{inviteToken,email:address,name:'Synthetic invitee',password:randomBytes(24).toString('base64url'),turnstileToken:'synthetic-pass'});return {status:response.status,body:await response.json() as unknown}}
        const existingResult=await signUpWith(existingToken,users.viewer.email),newResult=await signUpWith(newToken,newAddress)
        assert.deepEqual(existingResult,newResult,'an invitation to an address that already has an account answers exactly like one to a new address')
        const pending=Number((await admin.query('SELECT count(*) FROM sentinel_identity.signup_invites WHERE workspace_id=$1 AND redeemed_at IS NULL AND expires_at>now()',[workspace])).rows[0].count)
        const filler=Array.from({length:50-pending},()=>randomBytes(32).toString('hex'))
        await admin.query("INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at) SELECT h,'filler@college.example.test',$1,'viewer',now()+interval '1 day' FROM unnest($2::text[]) h",[workspace,filler])
        try{
          const capped=await client.request('/api/workspace/v1/invitations',{email:'one-too-many@college.example.test',role:'viewer'},{'x-veycord-workspace-id':workspace})
          assert.equal(capped.status,429,'one workspace cannot hold more than 50 pending invitations');assert.equal((await capped.json()).error.code,'INVITATION_LIMIT')
        } finally { await admin.query('DELETE FROM sentinel_identity.signup_invites WHERE token_hash=ANY($1::text[])',[filler]) }
        assert.equal(newResult.status,200)
        const existingInvite=(await admin.query('SELECT reserved_user_id,redeemed_at FROM sentinel_identity.signup_invites WHERE token_hash=$1',[createHash('sha256').update(existingToken).digest('hex')])).rows[0]
        assert.deepEqual(existingInvite,{reserved_user_id:null,redeemed_at:null},'the invitation for an existing account is not consumed')
        assert.ok((await admin.query('SELECT reserved_user_id FROM sentinel_identity.signup_invites WHERE token_hash=$1',[createHash('sha256').update(newToken).digest('hex')])).rows[0].reserved_user_id)
        // The person who already has an account opens the same link while signed in, sees what it is, and joins.
        const member=users.viewer,inWorkspace={'x-veycord-workspace-id':workspace}
        const openLink=(who:Client,inviteToken:unknown)=>who.request('/api/auth/invitation/preview',{inviteToken})
        const join=(who:Client,inviteToken:unknown)=>who.request('/api/auth/invitation/accept',{inviteToken})
        const access=async()=>(await admin.query('SELECT role,active FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2',[member.id,workspace])).rows[0]
        const refusedJoin=async(response:Response,status=400,code='INVITE_INVALID')=>{const body=await response.json() as {error:{code:string;message:string}};assert.deepEqual([response.status,body.error.code],[status,code]);return body}
        await resetBudgets()
        await refusedJoin(await openLink(new Client(),existingToken),401,'SIGN_IN_REQUIRED');await refusedJoin(await join(new Client(),existingToken),401,'SIGN_IN_REQUIRED')
        const halfway=new Client();assert.equal((await halfway.request('/api/auth/sign-in/email',{email:member.email,password:member.password})).status,200)
        await refusedJoin(await join(halfway,existingToken),401,'SIGN_IN_REQUIRED')
        // Someone else's link, an unknown one and a malformed one read the same, so a found link says nothing.
        const foreign=await refusedJoin(await join(users.analyst.client,existingToken))
        for(const wrong of [randomBytes(32).toString('base64url'),'short',null,{}]){assert.deepEqual(await refusedJoin(await openLink(member.client,wrong)),foreign);assert.deepEqual(await refusedJoin(await join(member.client,wrong)),foreign)}
        assert.deepEqual(await refusedJoin(await openLink(users.analyst.client,existingToken)),foreign)
        assert.equal(await access(),undefined)
        await resetBudgets()
        await admin.query("UPDATE sentinel_identity.session SET \"mfaVerifiedAt\"=now()-interval '6 minutes' WHERE \"userId\"=$1 AND \"mfaVerifiedAt\" IS NOT NULL",[member.id])
        const seen=await openLink(member.client,existingToken);assert.equal(seen.status,200)
        assert.deepEqual((await seen.json()).data,{workspaceName:'Invitation-only college',invitedBy:email,role:'viewer',member:false,codeNeeded:true})
        await refusedJoin(await join(member.client,existingToken),403,'FRESH_MFA_REQUIRED')
        assert.equal(await access(),undefined,'looking at an invitation joins nothing')
        const recent=()=>admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=$1 AND "mfaVerifiedAt" IS NOT NULL',[member.id])
        await recent()
        const atOnce=await Promise.all([1,2,3].map(()=>join(member.client,existingToken)))
        assert.equal(atOnce.filter(response=>response.status===200).length,1,'one link is used once');assert.deepEqual(await access(),{role:'viewer',active:true})
        assert.equal((await member.client.request('/api/workspace/v1/summary',undefined,inWorkspace)).status,200)
        assert.equal((await member.client.request('/api/workspace/v1/invitations',{email:'no@college.example.test',role:'viewer'},inWorkspace)).status,403,'the role is the invited one')
        assert.equal((await admin.query("SELECT count(*)::int AS n FROM public.audit_entries WHERE workspace_id=$1 AND action='member.joined' AND details->>'actorId'=$2",[workspace,member.id])).rows[0].n,1)
        await resetBudgets();await refusedJoin(await join(member.client,existingToken))
        // An invitation for someone who is already in changes nothing, so nobody can lose or gain a role by accident.
        const second=await inviteFor(member.email)
        assert.equal((await (await openLink(member.client,second)).json()).data.member,true)
        await refusedJoin(await join(member.client,second),409,'ALREADY_MEMBER');assert.deepEqual(await access(),{role:'viewer',active:true})
        // Removing a person ends every open invitation to them, so an older link is no way back in.
        assert.equal((await client.request('/api/workspace/v1/team/members',{memberId:member.id,role:'removed'},inWorkspace)).status,200)
        await refusedJoin(await join(member.client,second));assert.equal((await access()).active,false)
        assert.equal((await member.client.request('/api/workspace/v1/summary',undefined,inWorkspace)).status,403)
        // A new invitation after that is a decision to let them back in.
        await resetBudgets();const again=await inviteFor(member.email);await recent()
        await admin.query('UPDATE sentinel_identity.memberships SET left_at=now() WHERE user_id=$1 AND workspace_id=$2 AND NOT active',[member.id,workspace])
        assert.equal((await join(member.client,again)).status,200,'also for someone who left');assert.deepEqual(await access(),{role:'viewer',active:true})
        await admin.query('DELETE FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2',[member.id,workspace])
        // Lowering a role ends an older invitation with a higher one.
        await admin.query("INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES ($1,$2,'analyst')",[member.id,workspace]);await resetBudgets()
        const higher=await inviteFor(member.email)
        assert.equal((await client.request('/api/workspace/v1/team/members',{memberId:member.id,role:'viewer'},inWorkspace)).status,200)
        await refusedJoin(await join(member.client,higher))
        // People removed before this version may still have an open invitation. The upgrade ends it, and no other.
        await admin.query('UPDATE sentinel_identity.memberships SET active=false WHERE user_id=$1 AND workspace_id=$2',[member.id,workspace])
        const leftOver=await inviteFor(member.email),untouched=await inviteFor('untouched@college.example.test')
        await admin.query('DELETE FROM sentinel_identity.schema_version WHERE version>=17');await fixture.setup()
        const open=async(link:string)=>(await admin.query('SELECT 1 FROM sentinel_identity.signup_invites WHERE token_hash=$1',[createHash('sha256').update(link).digest('hex')])).rowCount
        assert.equal(await open(leftOver),0);assert.equal(await open(untouched),1)
        await admin.query('DELETE FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2',[member.id,workspace])
        // Cancelled, ended, and sent by someone who lost their access.
        for(const end of ['cancelled','expired','sender removed'] as const){
          await resetBudgets();await admin.query('TRUNCATE sentinel_identity.workspace_budget');const ending=await inviteFor(member.email);await recent()
          if(end==='cancelled')assert.equal((await client.request('/api/workspace/v1/team/invitations/cancel',{email:member.email},inWorkspace)).status,200)
          else if(end==='expired')await admin.query("UPDATE sentinel_identity.signup_invites SET created_at=now()-interval '8 days',expires_at=now()-interval '1 second' WHERE token_hash=$1",[createHash('sha256').update(ending).digest('hex')])
          else await admin.query("UPDATE sentinel_identity.memberships SET active=false WHERE user_id=$1 AND workspace_id=$2",[id,workspace])
          await refusedJoin(await openLink(member.client,ending));await refusedJoin(await join(member.client,ending));assert.equal(await access(),undefined,end)
        }
        await admin.query("UPDATE sentinel_identity.memberships SET active=true WHERE user_id=$1 AND workspace_id=$2",[id,workspace])
        await admin.query('DELETE FROM sentinel_identity.signup_invites WHERE email=$1',[member.email])
        const crossSite=await member.client.request('/api/auth/invitation/accept',{inviteToken:again},{origin:'https://attacker.example'})
        assert.equal(crossSite.status,403);await resetBudgets()
        const replay=await client.request('/api/auth/sign-up/email',{inviteToken:token,email:'second@college.example.test',name:'Replay attempt',password,turnstileToken:'synthetic-pass'})
        assert.equal(replay.status,400)
      } finally { globalThis.fetch=realFetch }
    })
    await t.test('open sign-up creates a private workspace only after email confirmation, within a daily cap',async()=>{
      const delivery={SENTINEL_TURNSTILE_SITE_KEY:'synthetic_site_key_000000',SENTINEL_TURNSTILE_SECRET:'synthetic_turnstile_secret_000',SENTINEL_CLOUDFLARE_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',SENTINEL_CLOUDFLARE_EMAIL_TOKEN:'synthetic-email-token-0000000',SENTINEL_EMAIL_FROM:'accounts@veycordsentinel.com'}
      const invitationOnly=createGateway({...env,...delivery})
      const open=createGateway({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true',SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:'5'})
      const mail:{to:string;subject:string;text:string}[]=[];const realFetch=globalThis.fetch
      globalThis.fetch=async(input,init)=>{
        const target=input instanceof Request?input.url:String(input)
        if(target==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){const response=new URLSearchParams(String(init?.body)).get('response');return Response.json({success:response==='synthetic-pass'||response==='synthetic-reset-pass',hostname:new URL(origin).hostname,action:response==='synthetic-reset-pass'?'password-reset':'signup'})}
        if(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/email\/sending\/send$/.test(target)){const message=JSON.parse(String(init?.body)) as {to:string;subject:string;text:string};mail.push(message);return Response.json({success:true,result:{delivered:[message.to]}})}
        throw new Error('Unexpected outbound request in identity test')
      }
      const settle=()=>new Promise(resolve=>setTimeout(resolve,150))
      const mailTo=(address:string,subject:RegExp)=>mail.filter(item=>item.to===address&&subject.test(item.subject))
      const waitForMail=async(address:string,subject:RegExp)=>{for(let attempt=0;attempt<50;attempt++){const message=mailTo(address,subject).at(-1);if(message)return message;await new Promise(resolve=>setTimeout(resolve,20))}throw new Error('Expected email was not sent')}
      const confirmationCode=async(address:string)=>(await waitForMail(address,/^Confirm/)).text.match(/code is (\d{8})/)![1]
      const confirm=(client:Client,email:string,code:unknown,extra:Record<string,string>={})=>client.request('/api/auth/confirm-email',{email,code},extra)
      const triesUsed=(id:string)=>count('SELECT attempts AS count FROM sentinel_identity.signup_codes WHERE user_id=$1',[id])
      const count=async(sql:string,params:unknown[]=[])=>Number((await admin.query(sql,params)).rows[0].count)
      const userId=async(address:string)=>(await admin.query('SELECT id FROM sentinel_identity."user" WHERE email=$1',[address])).rows[0]?.id as string|undefined
      const workspaceCount=()=>count('SELECT count(*) FROM public.workspaces')
      const terms=(await (await new Client(open).request('/api/auth/config')).json()).data
      const signup=(client:Client,email:string,extra:Record<string,unknown>={})=>client.request('/api/auth/sign-up/email',{email,name:'Synthetic founder',password:'synthetic-open-signup-password',workspaceName:'Synthetic Security Team',acceptedTerms:terms.termsVersion,turnstileToken:'synthetic-pass',...extra})
      try {
        await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends,sentinel_identity.password_reset_sends')
        assert.equal(terms.openSignup,true)
        assert.match(terms.termsVersion,/^\d{4}-\d{2}-\d{2}$/)
        assert.equal((await (await new Client(invitationOnly).request('/api/auth/config')).json()).data.openSignup,false)
        const usersBefore=await count('SELECT count(*) FROM sentinel_identity."user"'),workspacesBefore=await workspaceCount()
        assert.equal((await signup(new Client(invitationOnly),'founder@open.example.test')).status,400,'without the switch an invitation is still required')
        const bogusInvite=await signup(new Client(open),'founder@open.example.test',{inviteToken:'x'.repeat(43)})
        assert.equal(bogusInvite.status,400);assert.equal((await bogusInvite.json()).error.code,'INVITE_INVALID','an invitation token always selects the invitation path')
        assert.equal((await signup(new Client(open),'founder@open.example.test',{acceptedTerms:undefined})).status,400,'terms must be accepted')
        assert.equal((await signup(new Client(open),'founder@open.example.test',{acceptedTerms:'2000-01-01'})).status,400,'an outdated terms version is not accepted')
        for(const workspaceName of ['', ' ', 'x'.repeat(121), 42, 'Line\nbreak'])assert.equal((await signup(new Client(open),'founder@open.example.test',{workspaceName})).status,400)
        await resetBudgets()
        for(const email of ['not-an-address','a@b','spaced out@example.test'])assert.equal((await signup(new Client(open),email)).status,400)
        assert.equal((await signup(new Client(open),'founder@open.example.test',{name:'Visit\nhttps://phish.example'})).status,400,'names with control characters are refused')
        assert.equal((await signup(new Client(open),'founder@open.example.test',{turnstileToken:'synthetic-fail'})).status,400,'the bot check still applies')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user"'),usersBefore,'rejected attempts create no account')
        assert.equal(await count('SELECT COALESCE(sum(attempts),0) AS count FROM sentinel_identity.open_signup_daily'),0,'rejected attempts use no daily slot')
        await resetBudgets()
        const founder=new Client(open)
        const created=await signup(founder,'founder@open.example.test')
        assert.equal(created.status,200)
        const founderId=(await userId('founder@open.example.test'))!
        assert.equal(await workspaceCount(),workspacesBefore,'no workspace before the address is confirmed')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity.memberships WHERE user_id=$1',[founderId]),0)
        assert.equal((await admin.query('SELECT terms_version FROM sentinel_identity.open_signups WHERE user_id=$1',[founderId])).rows[0].terms_version,terms.termsVersion,'terms acceptance is recorded')
        const code=await confirmationCode('founder@open.example.test')
        assert.ok(!(await waitForMail('founder@open.example.test',/^Confirm/)).text.includes('Synthetic founder'),'the typed name is not echoed into mail')
        assert.ok(!(await waitForMail('founder@open.example.test',/^Confirm/)).text.includes('confirm-email='),'no link confirms a self-service account')
        // The code typed in any other browser is refused like a wrong code, and uses up no try.
        const otherBrowser=await confirm(new Client(open),'founder@open.example.test',code)
        assert.equal(await triesUsed(founderId),0)
        assert.equal(otherBrowser.status,400);assert.equal((await otherBrowser.json()).error.code,'EMAIL_CODE_INVALID')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE id=$1 AND "emailVerified"',[founderId]),0)
        assert.equal((await confirm(founder,'Founder@Open.example.test',code)).status,200)
        assert.equal((await confirm(founder,'founder@open.example.test',code)).status,400,'a code works once')
        const membership=(await admin.query('SELECT m.workspace_id,m.role,d.name FROM sentinel_identity.memberships m JOIN sentinel_identity.workspace_directory d USING(workspace_id) WHERE m.user_id=$1',[founderId])).rows
        assert.equal(membership.length,1);assert.equal(membership[0].role,'admin');assert.equal(membership[0].name,'Synthetic Security Team')
        const workspace=membership[0].workspace_id as string
        assert.notEqual(workspace,env.SENTINEL_WORKSPACE_ID)
        const limits=(await admin.query('SELECT max_events,max_event_bytes,max_cases FROM public.workspaces WHERE id=$1',[workspace])).rows[0]
        assert.ok(Number(limits.max_events)<=50000&&Number(limits.max_event_bytes)<=52428800&&limits.max_cases<=500,'self-service workspaces get pilot-sized quotas')
        // A sign-up for a confirmed address looks exactly like a new one, changes nothing and tells the owner.
        await resetBudgets()
        const repeat=await signup(new Client(open),'founder@open.example.test',{name:'Someone else',workspaceName:'Hijack attempt',password:'attacker-chosen-password'})
        const fresh=await signup(new Client(open),'second@open.example.test')
        assert.equal(repeat.status,fresh.status)
        assert.deepEqual(await repeat.json(),await fresh.json())
        for(const response of [repeat,fresh])assert.deepEqual(response.headers.getSetCookie().map(cookie=>cookie.split('=')[0]),[origin.startsWith('https:')?'__Host-veycord_signup':'veycord_signup'])
        await waitForMail('founder@open.example.test',/already have/i)
        assert.equal(await userId('founder@open.example.test'),founderId)
        assert.equal((await admin.query('SELECT workspace_name FROM sentinel_identity.open_signups WHERE user_id=$1',[founderId])).rows[0].workspace_name,'Synthetic Security Team')
        for(let i=0;i<3;i++)await signup(new Client(open),'founder@open.example.test')
        await settle()
        assert.equal(mailTo('founder@open.example.test',/already have/i).length,1,'existing-account notices are limited to one an hour')
        // The notice greets the owner by name, and an unconfirmed account's name came from whoever filled in the form.
        await resetBudgets()
        const unconfirmedInvitee='new-colleague@college.example.test'
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE email=$1 AND NOT "emailVerified"',[unconfirmedInvitee]),1)
        assert.equal((await signup(new Client(open),unconfirmedInvitee)).status,200)
        await settle()
        assert.equal(mailTo(unconfirmedInvitee,/already have/i).length,0,'no notice for an address nobody has confirmed')
        // An unconfirmed squatter is replaced by the next sign-up, and mail to that address stays throttled.
        await resetBudgets()
        const squatter=new Client(open),owner=new Client(open)
        assert.equal((await signup(squatter,'owner@open.example.test',{password:'squatter-chosen-password'})).status,200)
        const squatterId=await userId('owner@open.example.test')
        const ownerCode=await confirmationCode('owner@open.example.test')
        assert.equal((await signup(owner,'owner@open.example.test',{password:'owner-chosen-password-1'})).status,200)
        assert.notEqual(await userId('owner@open.example.test'),squatterId,'the unconfirmed squatter account was replaced')
        await settle()
        assert.equal(mailTo('owner@open.example.test',/^Confirm/).length,1,'confirmation mail to one address is throttled')
        assert.equal((await confirm(squatter,'owner@open.example.test',ownerCode)).status,400,'the replaced browser cannot confirm')
        // A code belongs to the account it was issued for, so one sent before the replacement confirms nothing, even in the
        // owner's browser. The owner gets a working code once the send throttle allows one.
        assert.equal((await confirm(owner,'owner@open.example.test',ownerCode)).status,400,'a code for the replaced account is dead')
        await admin.query("UPDATE sentinel_identity.verification_sends SET last_sent_at=last_sent_at-interval '6 minutes'")
        await resetBudgets()
        assert.equal((await signup(owner,'owner@open.example.test',{password:'owner-chosen-password-1'})).status,200)
        await settle()
        assert.equal(mailTo('owner@open.example.test',/^Confirm/).length,2)
        const freshCode=await confirmationCode('owner@open.example.test')
        assert.equal((await confirm(squatter,'owner@open.example.test',freshCode)).status,400,'the replaced browser cannot use the fresh code either')
        assert.equal((await confirm(owner,'owner@open.example.test',freshCode)).status,200)
        // A duplicated sign-up cookie is treated as no cookie, even when both copies carry the right value.
        await resetBudgets();await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
        const doubled=new Client(open)
        assert.equal((await signup(doubled,'doubled@open.example.test')).status,200)
        const doubledCode=await confirmationCode('doubled@open.example.test')
        const [cookieName,cookieValue]=[...doubled.cookies].find(([name])=>/veycord_signup$/.test(name))!
        const duplicated=await confirm(new Client(open),'doubled@open.example.test',doubledCode,{cookie:`${cookieName}=${cookieValue}; ${cookieName}=${cookieValue}`})
        assert.equal(duplicated.status,400);assert.equal((await duplicated.json()).error.code,'EMAIL_CODE_INVALID')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE email=$1 AND "emailVerified"',['doubled@open.example.test']),0)
        assert.equal((await confirm(doubled,'doubled@open.example.test',doubledCode)).status,200)
        await resetBudgets()
        assert.equal((await new Client(open).request('/api/auth/sign-in/email',{email:'owner@open.example.test',password:'squatter-chosen-password'})).status,401)
        assert.equal((await new Client(open).request('/api/auth/sign-in/email',{email:'owner@open.example.test',password:'owner-chosen-password-1'})).status,200)
        const identityPool=new Pool(identityPoolOptions(env.SENTINEL_AUTH_DATABASE_URL,true))
        try {
          assert.equal((await identityPool.query('SELECT sentinel_identity.provision_open_signup_workspace($1,$2) AS id',[founderId,'founder@open.example.test'])).rows[0].id,null,'provisioning runs once')
          assert.equal(await count('SELECT count(*) FROM sentinel_identity.memberships WHERE user_id=$1',[founderId]),1)
          // Unconfirmed self-service accounts expire; invited and confirmed ones are untouched.
          const strayId=(await userId('second@open.example.test'))!
          await admin.query(`UPDATE sentinel_identity.open_signups SET accepted_at=now()-interval '25 hours'`)
          await admin.query(`UPDATE sentinel_identity."user" SET "createdAt"=now()-interval '25 hours' WHERE NOT "emailVerified"`)
          const invitedPending=await count(`SELECT count(*) FROM sentinel_identity."user" u WHERE NOT u."emailVerified" AND NOT EXISTS(SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id)`)
          assert.equal((await identityPool.query('SELECT sentinel_identity.purge_expired_open_signups() AS purged')).rows[0].purged,1)
          assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE id=$1',[strayId]),0)
          assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE id=$1',[founderId]),1)
          assert.equal(await count(`SELECT count(*) FROM sentinel_identity."user" u WHERE NOT u."emailVerified" AND NOT EXISTS(SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id)`),invitedPending)
          for(const sql of ['INSERT INTO sentinel_identity.open_signups(user_id,workspace_name,terms_version,browser_nonce_hash) VALUES($1,$2,$3,$4)','INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) SELECT $1,gen_random_uuid(),$2 WHERE $3::text IS NOT NULL AND $4::text IS NOT NULL'])
            await assert.rejects(identityPool.query(sql,[randomUUID(),'admin','2026-12-11','a'.repeat(64)]),{code:'42501'},'the runtime role has no direct write access')
        } finally { await identityPool.end() }
        // A self-service account has no invitation, so declining must neither confirm nor remove it.
        await resetBudgets();await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
        const undecided=new Client(open);assert.equal((await signup(undecided,'undecided@open.example.test')).status,200)
        await confirmationCode('undecided@open.example.test')
        // A correctly signed link, which is never sent to a self-service account, must not get round the code.
        const signed=await createEmailVerificationToken(env.SENTINEL_AUTH_SECRET!,'undecided@open.example.test')
        for(const extra of [{},{decline:true},{newPassword:'someone-elses-password'}])assert.equal((await undecided.request('/api/auth/confirm-email',{token:signed,...extra})).status,400)
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE email=$1 AND NOT "emailVerified"',['undecided@open.example.test']),1)
        // The same address again takes no second place in the day, and one network cannot take them all.
        for(let i=0;i<6;i++){await resetBudgets();assert.equal((await signup(new Client(open),'undecided@open.example.test')).status,200)}
        assert.equal(await count('SELECT sum(attempts) AS count FROM sentinel_identity.open_signup_daily'),1)
        const claim=async(limit:number,address:string,networks:string[])=>(await admin.query('SELECT sentinel_identity.claim_open_signup($1,$2,$3) AS answer',[limit,address,networks])).rows[0].answer
        assert.equal(await claim(1,'undecided@open.example.test',[]),'day','a full day answers the same for an address that is waiting')
        const home='a'.repeat(64),street='b'.repeat(64);const answers:string[]=[]
        for(let i=0;i<11;i++)answers.push(await claim(1000,`n${i}@open.example.test`,[home,street]))
        assert.deepEqual(answers,[...Array(10).fill('ok'),'network']);assert.equal(await claim(1000,'elsewhere@open.example.test',['c'.repeat(64),street]),'ok')
        assert.equal(await count('SELECT sum(attempts) AS count FROM sentinel_identity.open_signup_daily'),12,'a refused network takes no place')
        // A short code can be guessed, so a code allows five tries, also when they arrive together, and then even the right one fails.
        await resetBudgets();await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends')
        const guessed='guessed@open.example.test',guesser=new Client(open);assert.equal((await signup(guesser,guessed)).status,200)
        const guessedId=(await userId(guessed))!,right=await confirmationCode(guessed),wrong=String((Number(right)+1)%100_000_000).padStart(8,'0')
        const stored=(await admin.query('SELECT code_hash FROM sentinel_identity.signup_codes WHERE user_id=$1',[guessedId])).rows[0].code_hash
        assert.ok(stored!==right&&stored!==createHash('sha256').update(right).digest('hex'),'only a keyed hash is stored')
        for(const odd of ['',right.slice(1),`${right}0`,Number(right),[right],null,{}])assert.equal((await confirm(guesser,guessed,odd)).status,400)
        assert.equal(await triesUsed(guessedId),0)
        const refusals=await Promise.all(Array.from({length:8},()=>confirm(guesser,guessed,wrong)))
        const bodies=await Promise.all(refusals.map(response=>response.text()))
        assert.ok(refusals.every(response=>response.status===400));assert.equal(new Set(bodies).size,1)
        assert.equal(await triesUsed(guessedId),5)
        const spent=await confirm(guesser,guessed,right);assert.equal(spent.status,400);assert.equal(await spent.text(),bodies[0],'running out of tries looks like a wrong code')
        // An address that already has an account gives the same answer.
        await resetBudgets();const prober=new Client(open);await signup(prober,'founder@open.example.test')
        const probe=await confirm(prober,'founder@open.example.test',wrong);assert.equal(probe.status,400);assert.equal(await probe.text(),bodies[0])
        // Asking again brings a new code with new tries, but only as often as the email limit allows.
        const resend=()=>guesser.request('/api/auth/send-verification-email',{email:guessed,turnstileToken:'synthetic-pass'})
        assert.equal((await resend()).status,200);await settle()
        assert.equal(await triesUsed(guessedId),5,'asking again too soon gives no new tries')
        await admin.query("UPDATE sentinel_identity.verification_sends SET last_sent_at=last_sent_at-interval '6 minutes'")
        assert.equal((await resend()).status,200);await settle()
        assert.equal(mailTo(guessed,/^Confirm/).length,2);assert.equal(await triesUsed(guessedId),0)
        const renewed=await confirmationCode(guessed)
        await admin.query("UPDATE sentinel_identity.signup_codes SET expires_at=now()-interval '1 second' WHERE user_id=$1",[guessedId])
        assert.equal((await confirm(guesser,guessed,renewed)).status,400,'an expired code is refused')
        await admin.query("UPDATE sentinel_identity.signup_codes SET expires_at=now()+interval '1 minute' WHERE user_id=$1",[guessedId])
        const both=await Promise.all([confirm(guesser,guessed,renewed),confirm(guesser,guessed,renewed)])
        assert.deepEqual(both.map(response=>response.status).sort(),[200,400],'one code confirms once')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity.memberships WHERE user_id=$1',[guessedId]),1)
        // The first code must survive a slow commit: the email step may not run before the new account is visible.
        await resetBudgets()
        await admin.query(`CREATE FUNCTION public.test_slow_commit() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.4); RETURN NULL; END';
          CREATE CONSTRAINT TRIGGER test_slow_commit AFTER INSERT ON sentinel_identity."user" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.test_slow_commit()`)
        try{
          const slow=new Client(open),started=await signup(slow,'slow@open.example.test');assert.equal(started.status,200)
          assert.match(started.headers.get('set-cookie')??'',/Max-Age=86400/,'the browser stays bound for as long as the account waits')
          assert.equal((await confirm(slow,'slow@open.example.test',await confirmationCode('slow@open.example.test'))).status,200)
        }finally{await admin.query('DROP TRIGGER test_slow_commit ON sentinel_identity."user";DROP FUNCTION public.test_slow_commit()')}
        // Confirming while the same address signs up again must settle one way or the other, without a database deadlock.
        for(let round=0;round<4;round++){
          await resetBudgets();await admin.query('TRUNCATE sentinel_identity.open_signup_daily');const address=`overlap${round}@open.example.test`,first=new Client(open),second=new Client(open)
          assert.equal((await signup(first,address)).status,200);const overlapCode=await confirmationCode(address)
          const [confirmed,again]=await Promise.all([confirm(first,address,overlapCode),signup(second,address)])
          assert.ok([200,400].includes(confirmed.status),`confirming answered ${confirmed.status}`);assert.equal(again.status,200)
          assert.equal(await count('SELECT count(*) FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE u.email=$1',[address]),confirmed.status===200?1:0)
        }
        // Signing in to a waiting account sends a code too, never a link.
        await resetBudgets();const later=new Client(open);assert.equal((await signup(later,'later@open.example.test')).status,200);await confirmationCode('later@open.example.test')
        await admin.query("UPDATE sentinel_identity.verification_sends SET last_sent_at=last_sent_at-interval '6 minutes'")
        assert.equal((await later.request('/api/auth/sign-in/email',{email:'later@open.example.test',password:'synthetic-open-signup-password'})).status,401);await settle()
        const laterMail=mailTo('later@open.example.test',/^Confirm/);assert.equal(laterMail.length,2);assert.ok(laterMail.every(message=>/code is \d{8}/.test(message.text)&&!message.text.includes('confirm-email=')))
        const runtime=new Pool(identityPoolOptions(env.SENTINEL_AUTH_DATABASE_URL,true))
        try{for(const sql of ['SELECT * FROM sentinel_identity.signup_codes','UPDATE sentinel_identity.signup_codes SET attempts=0'])await assert.rejects(runtime.query(sql),{code:'42501'},'the runtime role cannot read codes or reset tries')}finally{await runtime.end()}
        // The founder completes MFA and reaches only their own workspace.
        await resetBudgets()
        const login=await founder.request('/api/auth/sign-in/email',{email:'founder@open.example.test',password:'synthetic-open-signup-password'})
        assert.equal(login.status,200)
        const enabled=await (await founder.request('/api/auth/two-factor/enable',{password:'synthetic-open-signup-password',method:'totp'})).json()
        assert.equal((await founder.request('/api/auth/two-factor/verify-totp',{code:totp(new URL(enabled.totpURI).searchParams.get('secret')!)})).status,200)
        assert.equal((await founder.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':workspace})).status,200)
        assert.equal((await founder.request('/api/workspace/v1/summary',undefined,{'x-veycord-workspace-id':env.SENTINEL_WORKSPACE_ID})).status,403,'no access to other tenants')
        // The daily cap counts new accounts across every client; repeat addresses get their slot back.
        await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
        for(let i=0;i<4;i++){await resetBudgets();assert.equal((await signup(new Client(open),`cap-${i}@open.example.test`)).status,200)}
        for(let i=0;i<3;i++){await resetBudgets();assert.equal((await signup(new Client(open),'founder@open.example.test')).status,200)}
        await resetBudgets();assert.equal((await signup(new Client(open),'cap-4@open.example.test')).status,200)
        await resetBudgets()
        const capped=await signup(new Client(open),'cap-over@open.example.test')
        assert.equal(capped.status,429);assert.equal((await capped.json()).error.code,'SIGNUP_LIMIT_REACHED')
        assert.equal(await count('SELECT count(*) FROM sentinel_identity."user" WHERE email=$1',['cap-over@open.example.test']),0)
      } finally { await settle(); globalThis.fetch=realFetch }
    })
    await t.test('password reset needs a confirmed address, a bot check and a single-use link, and signs out every session',async()=>{
      const delivery={SENTINEL_TURNSTILE_SITE_KEY:'synthetic_site_key_000000',SENTINEL_TURNSTILE_SECRET:'synthetic_turnstile_secret_000',SENTINEL_CLOUDFLARE_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',SENTINEL_CLOUDFLARE_EMAIL_TOKEN:'synthetic-email-token-0000000',SENTINEL_EMAIL_FROM:'accounts@veycordsentinel.com'}
      const open=createGateway({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true'})
      const mail:{to:string;subject:string;text:string;html:string}[]=[];const realFetch=globalThis.fetch;let challenges=0
      globalThis.fetch=async(input,init)=>{
        const target=input instanceof Request?input.url:String(input)
        if(target==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){challenges++;const response=new URLSearchParams(String(init?.body)).get('response');return Response.json({success:response==='synthetic-pass'||response==='synthetic-reset-pass',hostname:new URL(origin).hostname,action:response==='synthetic-reset-pass'?'password-reset':'signup'})}
        if(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/email\/sending\/send$/.test(target)){const message=JSON.parse(String(init?.body)) as {to:string;subject:string;text:string;html:string};mail.push(message);return Response.json({success:true,result:{delivered:[message.to]}})}
        throw new Error('Unexpected outbound request in identity test')
      }
      const settle=()=>new Promise(resolve=>setTimeout(resolve,150))
      const mailTo=(address:string,subject:RegExp)=>mail.filter(item=>item.to===address&&subject.test(item.subject))
      const waitForMail=async(address:string,subject:RegExp)=>{for(let attempt=0;attempt<50;attempt++){const message=mailTo(address,subject).at(-1);if(message)return message;await new Promise(resolve=>setTimeout(resolve,20))}throw new Error('Expected email was not sent')}
      const linkParam=(message:{text:string},name:string)=>new URLSearchParams(new URL(message.text.match(/https?:\/\/\S+/)![0]).hash.slice(1)).get(name)!
      const terms=(await (await new Client(open).request('/api/auth/config')).json()).data
      const requestReset=(email:string,extra:Record<string,unknown>={})=>new Client(open).request('/api/auth/request-password-reset',{email,turnstileToken:'synthetic-reset-pass',...extra})
      const signIn=(client:Client,email:string,password:string)=>client.request('/api/auth/sign-in/email',{email,password})
      const address='reset@open.example.test',oldPassword='synthetic-reset-old-password',newPassword='synthetic-reset-new-password'
      try {
        await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends,sentinel_identity.password_reset_sends')
        const founder=new Client(open)
        assert.equal((await founder.request('/api/auth/sign-up/email',{email:address,name:'Synthetic reset user',password:oldPassword,workspaceName:'Synthetic Reset Team',acceptedTerms:terms.termsVersion,turnstileToken:'synthetic-pass'})).status,200)
        assert.equal((await founder.request('/api/auth/confirm-email',{email:address,code:(await waitForMail(address,/^Confirm/)).text.match(/code is (\d{8})/)![1]})).status,200)
        assert.equal((await founder.request('/api/auth/confirm-email',{token:'synthetic.invalid.token'})).status,400)
        assert.ok((await admin.query(`SELECT 1 FROM sentinel_identity.security_audit WHERE action='email.confirmed' AND success=false`)).rowCount,'refused confirmation links are audited')
        await resetBudgets()
        const before=new Client(open)
        assert.equal((await signIn(before,address,oldPassword)).status,200)
        assert.equal((await (await before.request('/api/session/v1')).json()).data.email,address)
        // An unconfirmed account gets no reset mail: confirming the address is the only way in for an unproven owner.
        assert.equal((await new Client(open).request('/api/auth/sign-up/email',{email:'unconfirmed@open.example.test',name:'Synthetic unconfirmed',password:oldPassword,workspaceName:'Synthetic Team',acceptedTerms:terms.termsVersion,turnstileToken:'synthetic-pass'})).status,200)
        await resetBudgets()
        assert.equal((await requestReset(address,{turnstileToken:'synthetic-fail'})).status,400,'the bot check applies')
        for(const email of ['not-an-address',42,'x'.repeat(250)+'@example.test'])assert.equal((await requestReset(email as string)).status,400)
        const known=await requestReset(address),unknown=await requestReset('nobody@open.example.test'),unconfirmed=await requestReset('unconfirmed@open.example.test')
        assert.equal(known.status,200);assert.equal(unknown.status,200);assert.equal(unconfirmed.status,200)
        const knownBody=await known.json()
        assert.deepEqual(knownBody,await unknown.json(),'known and unknown addresses get the same answer');assert.deepEqual(knownBody,await unconfirmed.json())
        const resetMail=await waitForMail(address,/reset/i)
        await settle()
        assert.equal(mailTo('nobody@open.example.test',/./).length,0)
        assert.equal(mailTo('unconfirmed@open.example.test',/reset/i).length,0,'unconfirmed accounts get no reset link')
        assert.doesNotMatch(resetMail.text+resetMail.html,/Synthetic reset user/,'the typed name never appears in reset mail')
        const token=linkParam(resetMail,'reset-password')
        assert.match(token,/^[A-Za-z0-9]{24}$/)
        assert.ok(resetMail.text.includes(`${origin}/account#reset-password=`),'the token travels in the fragment, never in a query string')
        const stored=(await admin.query<{identifier:string}>('SELECT v.identifier FROM sentinel_identity.verification v JOIN sentinel_identity."user" u ON u.id=v.value WHERE u.email=$1',[address])).rows.map(row=>row.identifier)
        assert.ok(stored.length>0,'the pending reset is recorded')
        assert.ok(!stored.some(identifier=>identifier.includes(token)),'a database read never yields a usable reset token')
        assert.ok((await admin.query(`SELECT 1 FROM sentinel_identity.security_audit a JOIN sentinel_identity."user" u ON u.id=a.user_id WHERE a.action='password.reset_requested' AND a.success=true AND u.email=$1`,[address])).rowCount,'reset requests for real accounts are recorded for operators')
        // More requests within five minutes send nothing more.
        await resetBudgets()
        for(let i=0;i<3;i++)assert.equal((await requestReset(address)).status,200)
        await settle()
        assert.equal(mailTo(address,/reset/i).length,1,'reset mail is throttled per address')
        // A confirmed address over its account budget must look like any other address.
        await resetBudgets()
        let overBudget:Response|undefined
        for(let i=0;i<15;i++)overBudget=await requestReset(address)
        assert.equal(overBudget!.status,200,'an exhausted account budget does not reveal that the address has an account')
        assert.deepEqual(await overBudget!.json(),knownBody)
        // The client budget is charged before the bot check and is the same for every address, so it may say 429.
        await resetBudgets()
        const checksBefore=challenges;const answers:number[]=[]
        for(let i=0;i<40;i++)answers.push((await requestReset(`flood-${i}@open.example.test`)).status)
        assert.equal(answers.at(-1),429,'a client over its budget is refused')
        assert.ok(challenges-checksBefore<40,'requests over the client budget skip the bot check')
        await resetBudgets()
        assert.equal((await new Client(open).request('/api/auth/reset-password',{token,newPassword:'too-short'})).status,400,'the password policy applies')
        assert.equal((await new Client(open).request('/api/auth/reset-password',{token:'A'.repeat(24),newPassword})).status,400,'an unknown token is refused')
        assert.equal((await new Client(open).request('/api/auth/reset-password',{token:'../'+token,newPassword})).status,400,'a malformed token is refused')
        assert.equal((await new Client(open).request('/api/auth/reset-password',{token,newPassword})).status,200)
        assert.equal((await new Client(open).request('/api/auth/reset-password',{token,newPassword:'synthetic-reset-third-password'})).status,400,'a reset link works once')
        assert.equal((await (await before.request('/api/session/v1')).json()).data,null,'a reset signs out every existing session')
        await resetBudgets()
        assert.equal((await signIn(new Client(open),address,oldPassword)).status,401,'the old password stops working')
        assert.equal((await signIn(new Client(open),address,newPassword)).status,200,'the new password works')
        await waitForMail(address,/password was changed/i)
        assert.equal(await (async()=>Number((await admin.query(`SELECT count(*) FROM sentinel_identity.security_audit WHERE action='password.reset' AND success=true`)).rows[0].count))(),1)
        assert.equal(await (async()=>Number((await admin.query(`SELECT count(*) FROM sentinel_identity.security_audit WHERE action='password.reset' AND success=false`)).rows[0].count))(),2,'refused reset links are audited')
      } finally { await settle(); globalThis.fetch=realFetch }
    })
    await t.test('password reset is unavailable without email delivery',async()=>{
      await resetBudgets()
      for(const path of ['/api/auth/request-password-reset','/api/auth/reset-password'])assert.equal((await new Client().request(path,{email:'admin@example.test',token:'A'.repeat(24),newPassword:'synthetic-password-value'})).status,503)
    })
    await t.test('workspace source keys require an administrator, fresh MFA, one-time secret display and can be revoked',async()=>{
      const adminClient=await signIn('admin')
      const sourceName='synthetic-wordpress-trial'
      const created=await adminClient.request('/api/workspace/v1/sources',{source:sourceName,ttlHours:24},{},'POST')
      assert.equal(created.status,503,'collector management must be disabled when the receiver is disabled')
      const enabledGateway=createGateway({...env,SENTINEL_COLLECTOR_ENABLED:'true'})
      try{
        const enabledAdmin=new Client(enabledGateway)
        const adminUser=users.admin
        await resetBudgets()
        const login=await enabledAdmin.request('/api/auth/sign-in/email',{email:adminUser.email,password:adminUser.password})
        assert.equal(login.status,200)
        const verify=await enabledAdmin.request('/api/auth/two-factor/verify-totp',{code:totp(adminUser.secret)})
        assert.equal(verify.status,200)
        const issued=await enabledAdmin.request('/api/workspace/v1/sources',{source:sourceName,ttlHours:24})
        assert.equal(issued.status,201)
        assert.equal(issued.headers.get('cache-control'),'no-store')
        const issuedBody=await issued.json() as {data:{id:string;source:string;token:string;expiresAt:string}}
        assert.equal(issuedBody.data.source,sourceName);assert.match(issuedBody.data.token,/^vsc_[A-Za-z0-9_-]{43}$/)
        const credential=(await admin.query('SELECT token_hash,source FROM public.collector_credentials WHERE workspace_id=$1 AND id=$2',[fixture.workspaceId,issuedBody.data.id])).rows[0]
        assert.equal(credential.source,sourceName);assert.notEqual(credential.token_hash,issuedBody.data.token)
        const rows=await enabledAdmin.request('/api/workspace/v1/sources')
        assert.equal(rows.status,200);const rowBody=await rows.json() as {data:{enabled:boolean;sources:{id:string;source:string}[]}}
        assert.equal(rowBody.data.enabled,true);assert.equal(rowBody.data.sources.some(row=>row.id===issuedBody.data.id&&row.source===sourceName),true)
        assert.equal(JSON.stringify(rowBody).includes(issuedBody.data.token),false)
        const eventResponse=await enabledGateway.fetch(new Request(origin+'/api/collector/v1/events',{method:'POST',headers:{authorization:`Bearer ${issuedBody.data.token}`,'content-type':'application/json'},body:JSON.stringify({events:[{eventId:'synthetic-managed-source',timestamp:new Date().toISOString(),event:'Synthetic web connection check',source:sourceName,host:'trial.example.test',severity:'low'}]})}))
        assert.equal(eventResponse.status,202)
        assert.equal((await admin.query('SELECT count(*) FROM public.events WHERE workspace_id=$1 AND source=$2',[fixture.workspaceId,sourceName])).rows[0].count,'1')
        const health=await enabledAdmin.request('/api/workspace/v1/source-health')
        assert.equal(health.status,200)
        const healthBody=await health.json() as {data:{enabled:boolean;windowHours:number;sources:{source:string;eventsLast24Hours:number;credentialStatus:string}[]}}
        assert.equal(healthBody.data.enabled,true);assert.equal(healthBody.data.windowHours,24)
        assert.ok(healthBody.data.sources.some(row=>row.source===sourceName&&row.eventsLast24Hours===1&&row.credentialStatus==='active'))
        for(const role of ['analyst','viewer'])assert.equal((await users[role].client.request('/api/workspace/v1/source-health')).status,200)
        await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval \'6 minutes\' WHERE "userId"=$1',[adminUser.id])
        const stale=await enabledAdmin.request('/api/workspace/v1/sources',{source:'stale-mfa-test',ttlHours:24})
        assert.equal(stale.status,403)
        const analyst=users.analyst.client
        assert.equal((await analyst.request('/api/workspace/v1/sources',{source:'role-denied-test',ttlHours:24})).status,403)
        const revoked=await enabledAdmin.request(`/api/workspace/v1/sources/${issuedBody.data.id}`,undefined,{origin},'DELETE')
        assert.equal(revoked.status,403,'stale MFA must also block revocation')
        assert.equal((await admin.query('SELECT revoked_at FROM public.collector_credentials WHERE workspace_id=$1 AND id=$2',[fixture.workspaceId,issuedBody.data.id])).rows[0].revoked_at,null)
        const freshAdmin=new Client(enabledGateway)
        await resetBudgets()
        assert.equal((await freshAdmin.request('/api/auth/sign-in/email',{email:adminUser.email,password:adminUser.password})).status,200)
        assert.equal((await freshAdmin.request('/api/auth/two-factor/verify-totp',{code:totp(adminUser.secret)})).status,200)
        // Delivery and clean-up rows can take a full log well past its limit. Stopping a stolen key must still work.
        await admin.query('UPDATE public.workspaces SET max_audit_entries=1 WHERE id=$1',[fixture.workspaceId])
        await admin.query("INSERT INTO public.audit_entries(id,workspace_id,action,actor,details) SELECT gen_random_uuid(),$1,'retention.applied','maintenance','{}'::jsonb FROM generate_series(1,40)",[fixture.workspaceId])
        const revoke=await freshAdmin.request(`/api/workspace/v1/sources/${issuedBody.data.id}`,undefined,{origin},'DELETE')
        await admin.query('UPDATE public.workspaces SET max_audit_entries=200000 WHERE id=$1',[fixture.workspaceId])
        assert.equal(revoke.status,200,JSON.stringify(await revoke.clone().json()))
        assert.ok((await admin.query('SELECT revoked_at FROM public.collector_credentials WHERE workspace_id=$1 AND id=$2',[fixture.workspaceId,issuedBody.data.id])).rows[0].revoked_at)
        const afterRevoke=await enabledGateway.fetch(new Request(origin+'/api/collector/v1/events',{method:'POST',headers:{authorization:`Bearer ${issuedBody.data.token}`,'content-type':'application/json'},body:JSON.stringify({events:[{eventId:'synthetic-after-revoke',timestamp:new Date().toISOString(),event:'Synthetic revoked connection check',source:sourceName,host:'trial.example.test',severity:'low'}]})}))
        assert.equal(afterRevoke.status,401)
      }finally{await enabledGateway.close()}
    })
    await t.test('role-negative mutations, operations, audit and cross-workspace references',async()=>{
      const findings=await (await users.admin.client.request('/api/workspace/v1/findings')).json();const findingId=findings.data[0].id
      for(const role of ['admin','analyst','viewer']){
        const client=users[role].client
        assert.equal((await client.request('/api/workspace/v1/operations')).status,role==='admin'?200:403)
        assert.equal((await client.request('/api/workspace/v1/audit')).status,role==='admin'?200:403)
        assert.equal((await client.request('/api/workspace/v1/events', {events:[]})).status,role==='admin'?400:403)
        assert.equal((await client.request('/api/workspace/v1/cases',{title:'Synthetic permission test',note:'Regression fixture',findingId})).status,role==='viewer'?403:201)
        assert.equal((await client.request('/api/workspace/v1/cases',{title:'CSRF'}, {origin:'https://foreign.example'})).status,403)
      }
      assert.equal((await users.analyst.client.request('/api/workspace/v1/cases',{title:'Foreign finding',note:'',findingId:randomUUID()})).status,404)
      assert.equal((await users.viewer.client.request('/api/workspace/v1/cases',{title:'Forge role',role:'admin',workspaceId:randomUUID(),findingId})).status,403)
    })
    await t.test('case update permissions are enforced for each role',async()=>{
      const response=await users.admin.client.request('/api/workspace/v1/cases');const data=await response.json() as {data?:{id:string;version:number}[];error?:{code:string}}
      assert.equal(response.status,200,`Case list failed safely: ${data.error?.code ?? 'unexpected response'}`)
      assert.ok(data.data?.[0]?.id,'Case list should return the cases created by the previous permission check')
      const {id}=data.data[0]
      let version=data.data[0].version
      for(const role of ['admin','analyst','viewer']) {
        const update=await users[role].client.request('/api/workspace/v1/cases/'+id,{note:'Verified case update',version},{},'PATCH')
        assert.equal(update.status,role==='viewer'?403:200)
        if(role!=='viewer')version=((await update.json()) as {data:{version:number}}).data.version
      }
      const change=async(role:string,body:object)=>{const answer=await users[role].client.request('/api/workspace/v1/cases/'+id,{...body,version},{},'PATCH');const item=(await answer.json() as {data?:{version:number;assigneeName:string|null;disposition:string}}).data;if(item)version=item.version;return {status:answer.status,name:item?.assigneeName,outcome:item?.disposition}}
      const name=(await admin.query('SELECT name FROM sentinel_identity."user" WHERE id=$1',[users.analyst.id])).rows[0].name
      assert.deepEqual(await change('admin',{assigneeId:users.analyst.id}),{status:200,name,outcome:'undetermined'})
      assert.deepEqual(await change('analyst',{note:'Written later'}),{status:200,name,outcome:'undetermined'},'saving notes does not make the screen forget who has the case')
      assert.deepEqual(await change('analyst',{disposition:'benign'}),{status:200,name,outcome:'benign'})
      assert.equal((await change('viewer',{assigneeId:null})).status,403)
      const outsider=randomUUID();await admin.query('INSERT INTO sentinel_identity."user"(id,name,email,"emailVerified") VALUES ($1,$2,$3,true)',[outsider,'Outsider',`${outsider}@example.test`])
      assert.equal((await change('admin',{assigneeId:outsider})).status,404,'only someone in this workspace can get a case')
      await admin.query('DELETE FROM sentinel_identity."user" WHERE id=$1',[outsider])
      assert.deepEqual(await change('admin',{assigneeId:null}),{status:200,name:null,outcome:'benign'})
    })
    await t.test('encoded admin-only routes cannot bypass role checks',async()=>{
      for(const role of ['analyst','viewer'])for(const path of ['/%61udit','/%6fperations'])assert.equal((await users[role].client.request('/api/workspace/v1'+path)).status,400)
    })
    await t.test('workspace limits coordinate across actual Node processes, persist on restart and isolate accounts',async()=>{
      const user=users.admin
      // Hold the fixture window in the next minute so a wall-clock rollover cannot split this burst.
      await admin.query("INSERT INTO sentinel_identity.workspace_budget(workspace_id,user_id,kind,window_start,attempts) VALUES ($1,$2,'read',date_trunc('minute',now())+interval '1 minute',1)",[fixture.workspaceId,user.id])
      const ports=[await freePort(),await freePort()];const children:ReturnType<typeof spawn>[]=[]
      const cookie=[...user.client.cookies].map(([k,v])=>`${k}=${v}`).join('; ')
      async function start(port:number){
        const runtime={...env} as Record<string,string|undefined>
        for(const key of ['DATABASE_ADMIN_URL','DATABASE_ADMIN_ALLOW_LOCAL_INSECURE','SENTINEL_APP_PASSWORD','SENTINEL_AUTH_RUNTIME_PASSWORD'])delete runtime[key]
        const base=`http://127.0.0.1:${port}`
        const child=spawn(process.execPath,['build/server/node.js'],{env:{...runtime,SENTINEL_PORT:String(port),SENTINEL_AUTH_ORIGIN:base},stdio:'ignore'});children.push(child)
        let ready=false;for(let i=0;i<60;i++){try{ready=(await fetch(base+'/api/v1/health')).ok}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100))}assert.ok(ready,'budget test Node instance must start')
        return child
      }
      async function stop(child:ReturnType<typeof spawn>){child.kill('SIGTERM');await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve())})}
      try{
        await start(ports[0]);await start(ports[1])
        const responses=await Promise.all(Array.from({length:80},(_,index)=>fetch(`http://127.0.0.1:${ports[index%2]}/api/workspace/v1/rules`,{headers:{cookie}})))
        assert.equal(responses.filter(r=>r.status===200).length,59);assert.equal(responses.filter(r=>r.status===429).length,21)
        for(const response of responses)if(response.status===429){assert.ok(Number(response.headers.get('retry-after'))>=1&&Number(response.headers.get('retry-after'))<=60);assert.equal(response.headers.get('cache-control'),'no-store')}
        assert.equal((await admin.query("SELECT attempts FROM sentinel_identity.workspace_budget WHERE workspace_id=$1 AND user_id=$2 AND kind='read'",[fixture.workspaceId,user.id])).rows[0].attempts,61)
        assert.equal((await users.viewer.client.request('/api/workspace/v1/summary')).status,200)
        await stop(children[0]);await start(ports[0])
        assert.equal((await fetch(`http://127.0.0.1:${ports[0]}/api/workspace/v1/rules`,{headers:{cookie}})).status,429)
        // A fresh cookie for the same account does not provide a new allowance.
        const fresh=await signIn('admin');assert.equal((await fresh.request('/api/workspace/v1/rules')).status,429)
        const spoof=await users.viewer.client.request('/api/workspace/v1/rules',undefined,{'x-user-id':user.id,'x-workspace-id':randomUUID()});assert.equal(spoof.status,200)
      }finally{for(const child of children)if(child.exitCode===null)await stop(child)}
    })
    await t.test('read, case-write and ingest budgets are separate and roll over without key growth',async()=>{
      const client=await signIn('admin');const findingId=(await client.request('/api/workspace/v1/findings')).ok;assert.ok(findingId)
      const body={title:'Bounded quota regression',note:''}
      const outcomes=[];for(let i=0;i<12;i++)outcomes.push((await client.request('/api/workspace/v1/cases',body)).status)
      assert.equal(outcomes.filter(status=>status===201).length,10);assert.equal(outcomes.filter(status=>status===429).length,2)
      assert.equal((await client.request('/api/workspace/v1/rules')).status,200)
      const ingest=[];for(let i=0;i<12;i++)ingest.push((await client.request('/api/workspace/v1/events',{events:[]})).status)
      assert.equal(ingest.filter(status=>status===400).length,10);assert.equal(ingest.filter(status=>status===429).length,2)
      const rows=await admin.query('SELECT kind FROM sentinel_identity.workspace_budget WHERE user_id=$1',[users.admin.id]);assert.equal(rows.rowCount,3)
      await admin.query("UPDATE sentinel_identity.workspace_budget SET window_start=now()-interval '2 minutes' WHERE user_id=$1",[users.admin.id])
      assert.equal((await client.request('/api/workspace/v1/cases',body)).status,201)
      assert.equal((await admin.query('SELECT kind FROM sentinel_identity.workspace_budget WHERE user_id=$1',[users.admin.id])).rowCount,3)
    })
    await t.test('budget storage failure blocks mutations without a process-local fallback',async()=>{
      const before=(await admin.query('SELECT count(*) FROM public.cases WHERE workspace_id=$1',[fixture.workspaceId])).rows[0].count
      await admin.query('REVOKE INSERT,UPDATE ON sentinel_identity.workspace_budget FROM sentinel_identity_app')
      try{
        const result=await users.admin.client.request('/api/workspace/v1/cases',{title:'Must not be stored'})
        assert.equal(result.status,503);assert.equal((await result.json()).error.code,'BUDGET_UNAVAILABLE')
      }finally{await admin.query('GRANT INSERT,UPDATE ON sentinel_identity.workspace_budget TO sentinel_identity_app')}
      assert.equal((await admin.query('SELECT count(*) FROM public.cases WHERE workspace_id=$1',[fixture.workspaceId])).rows[0].count,before)
    })
    await t.test('concurrent user mutations retain distinct server audit attribution',async()=>{
      const findings=await (await users.admin.client.request('/api/workspace/v1/findings')).json();const findingId=findings.data[0].id
      await Promise.all(['admin','analyst'].map(async role=>assert.equal((await users[role].client.request('/api/workspace/v1/cases',{title:`Attribution ${role}`,note:'',findingId})).status,201)))
      const entries=(await admin.query("SELECT details FROM public.audit_entries WHERE workspace_id=$1 AND actor='user' AND action='case.created'",[fixture.workspaceId])).rows
      assert.ok(entries.some(r=>r.details.actorId===users.admin.id));assert.ok(entries.some(r=>r.details.actorId===users.analyst.id));assert.ok(entries.every(r=>r.details.actorId!==users.viewer.id))
      assert.equal((await users.admin.client.request('/api/workspace/v1/cases',{title:'Spoof actor',findingId,actorId:users.viewer.id})).status,400)
    })
    await t.test('every member can read the story of a finding, and nobody else',async()=>{
      const path=`/api/workspace/v1/findings/${(await (await users.admin.client.request('/api/workspace/v1/findings')).json()).data[0].id}/story`
      for(const role of ['admin','analyst','viewer']){const answer=await users[role].client.request(path);assert.equal(answer.status,200,role);assert.deepEqual(Object.keys((await answer.json()).data),['steps','more'])}
      assert.equal((await new Client().request(path)).status,401)
      assert.equal((await users.viewer.client.request(path.replace('/story','/stories'))).ok,false)
    })
    await t.test('recovery code is one-use, including simultaneous challenges',async()=>{
      const user=users.admin;const a=new Client(),b=new Client()
      for(const client of [a,b])assert.equal((await client.request('/api/auth/sign-in/email',{email:user.email,password:user.password})).status,200)
      const results=await Promise.all([a,b].map(client=>client.request('/api/auth/two-factor/verify-backup-code',{code:user.codes[0]})))
      assert.equal(results.filter(r=>r.ok).length,1)
      const reuse=new Client();assert.equal((await reuse.request('/api/auth/sign-in/email',{email:user.email,password:user.password})).status,200)
      assert.equal((await reuse.request('/api/auth/two-factor/verify-backup-code',{code:user.codes[0]})).ok,false)
      assert.equal((await reuse.request('/api/workspace/v1/summary')).status,401)
    })
    await t.test('expired MFA challenges cannot create an assured session',async()=>{
      const user=users.admin;const client=new Client()
      assert.equal((await client.request('/api/auth/sign-in/email',{email:user.email,password:user.password})).status,200)
      await admin.query('UPDATE sentinel_identity.verification SET "expiresAt"=now()-interval \'1 minute\'')
      assert.equal((await client.request('/api/auth/two-factor/verify-totp',{code:totp(user.secret)})).ok,false)
      assert.equal((await client.request('/api/workspace/v1/summary')).status,401)
    })
    await t.test('revoking other sessions and logout invalidate server access',async()=>{
      const a=await signIn('analyst'),b=await signIn('analyst')
      assert.equal((await a.request('/api/auth/revoke-other-sessions',{})).status,200)
      assert.equal((await b.request('/api/workspace/v1/summary')).status,401)
      assert.equal((await a.request('/api/auth/sign-out',{})).status,200)
      assert.equal((await a.request('/api/workspace/v1/summary')).status,401)
    })
    await t.test('idle, absolute and stored expiry fail closed; stale MFA cannot change security',async()=>{
      for(const column of ['lastActiveAt','createdAt','expiresAt']){
        const client=await signIn('viewer');const interval=column==='lastActiveAt'?'61 minutes':'13 hours'
        await admin.query(`UPDATE sentinel_identity.session SET "${column}"=now()-interval '${interval}' WHERE "userId"=$1`,[users.viewer.id])
        assert.equal((await client.request('/api/workspace/v1/summary')).status,401)
      }
      const client=await signIn('viewer');await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval \'6 minutes\' WHERE "userId"=$1',[users.viewer.id])
      assert.equal((await client.request('/api/auth/revoke-other-sessions',{})).status,403)
    })
    await t.test('membership revocation and role downgrade apply to existing cookies',async()=>{
      const client=await signIn('analyst');await admin.query("UPDATE sentinel_identity.memberships SET role='viewer' WHERE user_id=$1",[users.analyst.id])
      assert.equal((await client.request('/api/workspace/v1/cases',{title:'Downgraded'})).status,403)
      // Neither an invitation to this person nor one they sent may be a way back in.
      for(const [address,sender] of [[users.analyst.email,users.admin.id],['second-address@example.test',users.analyst.id]])await admin.query("INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at,issued_by) VALUES ($1,$2,$3,'admin',now()+interval '7 days',$4)",[randomBytes(32).toString('hex'),address,fixture.workspaceId,sender])
      await operator('membership',{email:users.analyst.email,role:'viewer',active:false})
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM sentinel_identity.signup_invites WHERE redeemed_at IS NULL AND workspace_id=$3 AND (email=$1 OR issued_by=$2)',[users.analyst.email,users.analyst.id,fixture.workspaceId])).rows[0].n,0)
      assert.equal((await client.request('/api/workspace/v1/summary')).status,401)
      const revoked=await signIn('analyst');assert.equal((await revoked.request('/api/workspace/v1/summary')).status,403)
      await assert.rejects(operator('membership',{email:users.admin.email,role:'viewer',active:true}))
      assert.equal((await admin.query('SELECT role FROM sentinel_identity.memberships WHERE user_id=$1',[users.admin.id])).rows[0].role,'admin')
    })
    await t.test('unsafe identity roles and grants are rejected at startup',async()=>{
      const config=identityConfig(env)!
      const adminUrl=env.DATABASE_ADMIN_URL
      await assert.rejects(createIdentityService({...config,database:adminUrl}),/runtime privileges/)
      for(const [privilege,table] of [['UPDATE','sentinel_identity.memberships'],['TRUNCATE','sentinel_identity.security_audit'],['SELECT','public.cases']]){
        await admin.query(`GRANT ${privilege} ON ${table} TO sentinel_identity_app`)
        try{await assert.rejects(createIdentityService(config),/runtime privileges/)}finally{await admin.query(`REVOKE ${privilege} ON ${table} FROM sentinel_identity_app`)}
      }
    })
    await t.test('identity runtime cannot alter membership or rewrite audit, or read telemetry',async()=>{
      const config=identityConfig(env)!;const restricted=new Pool(identityPoolOptions(config.database,config.local))
      try{
        assert.ok((await restricted.query('SELECT role FROM sentinel_identity.memberships')).rowCount)
        await restricted.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES ('fixture.acl',$1,true)",[users.admin.id])
        for(const sql of ['UPDATE sentinel_identity.memberships SET active=false','UPDATE sentinel_identity.security_audit SET success=false','DELETE FROM sentinel_identity.security_audit','TRUNCATE sentinel_identity.security_audit','SELECT * FROM public.cases'])await assert.rejects(restricted.query(sql))
      }finally{await restricted.end()}
      const telemetry=new Pool({connectionString:env.DATABASE_URL,ssl:false,max:1})
      try {
        assert.ok((await telemetry.query('SELECT id,name FROM sentinel_identity."user" LIMIT 1')).rowCount)
        assert.equal((await telemetry.query("SELECT has_function_privilege(current_user,'public.issue_collector_credential(uuid,text,text,integer,text)','EXECUTE') AS allowed")).rows[0].allowed,true)
        await assert.rejects(telemetry.query("INSERT INTO public.collector_credentials(id,workspace_id,source,token_hash,expires_at) VALUES($1,$2,'direct-test',$3,now()+interval '1 hour')",[randomUUID(),fixture.workspaceId,createHash('sha256').update(randomBytes(32)).digest('hex')]))
        await assert.rejects(telemetry.query('UPDATE public.collector_credentials SET revoked_at=now() WHERE false'))
        await assert.rejects(telemetry.query('SELECT email FROM sentinel_identity."user" LIMIT 1'))
        await assert.rejects(telemetry.query('SELECT password FROM sentinel_identity.account LIMIT 1'))
        await assert.rejects(telemetry.query('SELECT secret FROM sentinel_identity."twoFactor" LIMIT 1'))
      } finally { await telemetry.end() }
    })
    await t.test('tampered session cookies cannot authenticate',async()=>{
      const client=await signIn('admin')
      for(const [key,value] of client.cookies)if(key.includes('session_token'))client.cookies.set(key,value+'tampered')
      assert.equal((await client.request('/api/workspace/v1/summary')).status,401)
    })
    await t.test('HTTPS auth responses issue secure host-only cookies without forwarded-header trust',async()=>{
      const secure=createGateway({...env,SENTINEL_AUTH_ORIGIN:'https://sentinel.example.test'})
      try {
        // Use an unenrolled newly provisioned account for a session response.
        const password=randomBytes(24).toString('base64url');await operator('provision',{email:'secure@example.test',name:'Secure fixture',password,role:'viewer'})
        const response=await secure.fetch(new Request('https://sentinel.example.test/api/auth/sign-in/email',{method:'POST',headers:{origin:'https://sentinel.example.test','content-type':'application/json','x-forwarded-for':'203.0.113.77'},body:JSON.stringify({email:'secure@example.test',password})}))
        assert.equal(response.status,200);const cookies=response.headers.getSetCookie();assert.ok(cookies.some(c=>c.includes('session_token=')&&/; Secure/i.test(c)&&/; HttpOnly/i.test(c)&&! /; Domain=/i.test(c)))
        assert.equal((await admin.query('SELECT "ipAddress" FROM sentinel_identity.session s JOIN sentinel_identity."user" u ON u.id=s."userId" WHERE u.email=$1',['secure@example.test'])).rows[0].ipAddress,'')
      } finally{await secure.close()}
    })
    await t.test('repeated denials from one viewer write at most one audit row per minute and keep the 403',async()=>{
      await freshMinute()
      // An earlier test deactivates the analyst; this test needs a second active non-admin member, so restore it and put it back afterwards.
      const analystMembership=(await admin.query('SELECT role,active FROM sentinel_identity.memberships WHERE user_id=$1',[users.analyst.id])).rows[0]
      await admin.query("UPDATE sentinel_identity.memberships SET role='analyst',active=true WHERE user_id=$1",[users.analyst.id])
      try {
      const viewer=await signIn('viewer'),analyst=await signIn('analyst')
      const denials=async()=>Number((await admin.query("SELECT count(*) FROM sentinel_identity.security_audit WHERE action='workspace.denied' AND user_id=$1",[users.viewer.id])).rows[0].count)
      const before=await denials()
      for(let i=0;i<25;i++){
        const denied=await viewer.request('/api/workspace/v1/operations')
        assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{error:{code:'ACCESS_DENIED',message:'Your workspace role does not allow this action'}})
      }
      assert.equal(await denials(),before+1)
      const otherBefore=Number((await admin.query("SELECT count(*) FROM sentinel_identity.security_audit WHERE action='workspace.denied' AND user_id=$1",[users.analyst.id])).rows[0].count)
      assert.equal((await analyst.request('/api/workspace/v1/operations')).status,403)
      assert.equal(Number((await admin.query("SELECT count(*) FROM sentinel_identity.security_audit WHERE action='workspace.denied' AND user_id=$1",[users.analyst.id])).rows[0].count),otherBefore+1,'one user\'s throttle does not hide another user\'s denial')
      } finally { await admin.query('UPDATE sentinel_identity.memberships SET role=$2,active=$3 WHERE user_id=$1',[users.analyst.id,analystMembership.role,analystMembership.active]) }
    })
    await t.test('a full security audit table raises a secret-free alert without blocking sign-in, MFA or denials',async()=>{
      const auditCount=async()=>Number((await admin.query('SELECT count(*) FROM sentinel_identity.security_audit')).rows[0].count)
      await admin.query('ALTER TABLE sentinel_identity.security_audit DISABLE TRIGGER identity_audit_capacity')
      try {
        await admin.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success) SELECT 'synthetic.capacity_fill',NULL,true FROM generate_series(1,GREATEST(0,100000-(SELECT count(*) FROM sentinel_identity.security_audit)))")
      } finally { await admin.query('ALTER TABLE sentinel_identity.security_audit ENABLE TRIGGER identity_audit_capacity') }
      assert.equal(await auditCount(),100000)
      const logged:string[]=[];const realError=console.error
      console.error=(...args:unknown[])=>{logged.push(args.map(String).join(' '))}
      try {
        const client=await signIn('viewer')
        const denied=await client.request('/api/workspace/v1/operations')
        assert.equal(denied.status,403);assert.equal((await denied.json()).error.code,'ACCESS_DENIED')
        assert.equal(await auditCount(),100000,'nothing was written past the cap')
      } finally {
        console.error=realError
        await admin.query("DELETE FROM sentinel_identity.security_audit WHERE action='synthetic.capacity_fill'")
      }
      const alerts=logged.map(line=>{try{return JSON.parse(line) as Record<string,unknown>}catch{return null}}).filter(entry=>entry?.event==='security_audit.write_failed') as Record<string,unknown>[]
      assert.deepEqual(new Set(alerts.map(alert=>alert.action)),new Set(['sign-in.email','mfa.verified','workspace.denied']))
      for(const alert of alerts){assert.deepEqual(Object.keys(alert).sort(),['action','event','level','reason']);assert.equal(alert.level,'alert');assert.equal(alert.reason,'capacity')}
      for(const line of logged)for(const secret of [users.viewer.id,users.viewer.email,users.viewer.password])assert.ok(!line.includes(secret),'alerts carry no user identifiers or credentials')
    })
    await t.test('step-up MFA from an existing session is budgeted per account and shares the sign-in lockout',async()=>{
      await freshMinute()
      const user=users.viewer,client=await signIn('viewer')
      try {
      const lockState=async()=>(await admin.query('SELECT "failedVerificationCount" AS failed,"lockedUntil" IS NOT NULL AND "lockedUntil">now() AS locked FROM sentinel_identity."twoFactor" WHERE "userId"=$1',[user.id])).rows[0]
      const wrong=String((Number(totp(user.secret))+500000)%1000000).padStart(6,'0')
      // A malformed workspace header must not hide the session from the account budget.
      const statuses:number[]=[]
      for(let i=0;i<6;i++)statuses.push((await client.request('/api/auth/two-factor/verify-totp',{code:wrong},{'x-veycord-workspace-id':'x'})).status)
      assert.deepEqual(statuses.slice(0,5).map(status=>status===429),[false,false,false,false,false]);assert.equal(statuses[5],429)
      assert.equal((await lockState()).failed,5)
        for(let i=0;i<5;i++){await resetBudgets();assert.notEqual((await client.request('/api/auth/two-factor/verify-totp',{code:wrong})).status,200)}
        assert.equal((await lockState()).locked,true,'session-path failures count toward the account lockout')
        await resetBudgets()
        const whileLocked=await client.request('/api/auth/two-factor/verify-totp',{code:totp(user.secret)})
        assert.equal(whileLocked.status,429,'a correct code is refused while locked');assert.equal((await whileLocked.json()).error.code,'MFA_LOCKED')
        // An expired lock starts a fresh count, as on the sign-in path, so one typo afterwards does not lock again.
        await admin.query('UPDATE sentinel_identity."twoFactor" SET "lockedUntil"=now()-interval \'1 second\' WHERE "userId"=$1',[user.id])
        await resetBudgets();assert.notEqual((await client.request('/api/auth/two-factor/verify-totp',{code:wrong})).status,200)
        assert.deepEqual(await lockState(),{failed:1,locked:false})
        const audited=await admin.query("SELECT count(*)::int AS count FROM sentinel_identity.security_audit WHERE action='two-factor.verify-totp' AND success=false AND user_id=$1",[user.id])
        assert.ok(audited.rows[0].count>=10,'failed step-up attempts are attributed to the account')
      } finally {
        await admin.query('UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=0,"lockedUntil"=NULL WHERE "userId"=$1',[user.id])
        await resetBudgets()
      }
    })
    await t.test('an authenticator code is accepted once per account',async()=>{
      await resetBudgets()
      const user=users.analyst,code=totp(user.secret)
      const first=new Client();assert.equal((await first.request('/api/auth/sign-in/email',{email:user.email,password:user.password})).status,200)
      assert.equal((await first.request('/api/auth/two-factor/verify-totp',{code})).status,200)
      const before=Number((await admin.query('SELECT count(*) FROM sentinel_identity.session WHERE "userId"=$1',[user.id])).rows[0].count)
      const second=new Client();assert.equal((await second.request('/api/auth/sign-in/email',{email:user.email,password:user.password})).status,200)
      const replay=await second.request('/api/auth/two-factor/verify-totp',{code})
      assert.equal(replay.status,401,'a code that already signed someone in is refused');assert.equal((await replay.json()).error.code,'AUTH_REJECTED')
      assert.deepEqual(replay.headers.getSetCookie().filter(cookie=>/session_token=[^;]/.test(cookie)),[],'a refused replay sets no session cookie')
      assert.equal((await admin.query('SELECT "failedVerificationCount" AS failed FROM sentinel_identity."twoFactor" WHERE "userId"=$1',[user.id])).rows[0].failed,1,'a reused code counts as a failed attempt instead of clearing the lockout count')
      await admin.query('UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=0 WHERE "userId"=$1',[user.id])
      assert.equal((await second.request('/api/workspace/v1/summary')).status,401)
      assert.equal(Number((await admin.query('SELECT count(*) FROM sentinel_identity.session WHERE "userId"=$1',[user.id])).rows[0].count),before,'the replayed sign-in leaves no session behind')
      assert.equal((await admin.query("SELECT count(*)::int AS count FROM sentinel_identity.security_audit WHERE action='mfa.code_reused' AND user_id=$1",[user.id])).rows[0].count,1)
      await resetBudgets()
    })
    await t.test('ended or hoarded sessions cannot use up the room everyone needs to sign in',async()=>{
      const fill=(count:number,age:string)=>admin.query(`INSERT INTO sentinel_identity.session(id,token,"userId","expiresAt","createdAt","updatedAt","lastActiveAt") SELECT 'fill-'||gen_random_uuid(),'fill-'||gen_random_uuid(),$1,now()+interval '1 hour',now()-$3::interval,now(),now()-$3::interval FROM generate_series(1,$2) n`,[users.viewer.id,count,age])
      const admins=await signIn('admin')
      await admin.query('ALTER TABLE sentinel_identity.session DISABLE TRIGGER identity_session_capacity')
      try{await fill(10000,'40 minutes');await fill(200,'1 minute')}finally{await admin.query('ALTER TABLE sentinel_identity.session ENABLE TRIGGER identity_session_capacity')}
      const restarted=createGateway(env)
      try{
        await resetBudgets()
        const client=new Client(restarted)
        assert.equal((await client.request('/api/auth/sign-in/email',{email:users.analyst.email,password:users.analyst.password})).status,200,'a table full of old sessions does not lock people out')
        assert.equal((await admin.query("SELECT count(*)::int AS n FROM sentinel_identity.session WHERE \"userId\"=$1",[users.viewer.id])).rows[0].n,20)
        assert.equal((await admins.request('/api/workspace/v1/summary')).status,200,'other people stay signed in')
      }finally{await restarted.close();await admin.query("DELETE FROM sentinel_identity.session WHERE id LIKE 'fill-%'")}
    })
    await t.test('a flood from one session is refused on every route before it reaches the database',async()=>{
      const restarted=createGateway(env)
      const send=(path:string,cookie:string,body?:unknown)=>restarted.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{cookie,...(body?{origin,'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}))
      try{
        for(let count=0;count<240;count+=1)assert.notEqual((await send('/api/auth/config','veycord.session_token=invented')).status,429)
        for(const path of ['/api/session/v1','/api/workspace/v1/summary'])assert.equal((await send(path,'veycord.session_token =invented')).status,429)
        for(const path of ['/api/auth/change-password','/api/auth/revoke-other-sessions','/api/feedback/v1/bug-reports'])assert.equal((await send(path,'veycord.session_token=%69nvented',{})).status,429)
        assert.notEqual((await send('/api/session/v1','veycord.session_token=someone-else')).status,429)
      }finally{await restarted.close()}
    })
    await t.test('background refreshes do not keep an unattended session alive',async()=>{
      const client=await signIn('admin')
      const age=async()=>Number((await admin.query('SELECT min(extract(epoch FROM now()-"lastActiveAt")) AS age FROM sentinel_identity.session WHERE "userId"=$1',[users.admin.id])).rows[0].age)
      const quiet=()=>admin.query(`UPDATE sentinel_identity.session SET "lastActiveAt"=now()-interval '50 minutes' WHERE "userId"=$1`,[users.admin.id])
      await quiet()
      assert.equal((await client.request('/api/workspace/v1/summary',undefined,{'x-veycord-background':'1'})).status,200)
      assert.ok(await age()>1100,'a page refreshing itself is not a person')
      assert.equal((await client.request('/api/workspace/v1/summary')).status,200,'fifty minutes away is not too long');assert.ok(await age()<1100)
      await admin.query(`UPDATE sentinel_identity.session SET "lastActiveAt"=now()-interval '61 minutes' WHERE "userId"=$1`,[users.admin.id])
      assert.equal((await client.request('/api/workspace/v1/summary',undefined,{'x-veycord-background':'1'})).status,401)
    })
    await t.test('identity retention removes only rows past their window',async()=>{
      const marker=randomUUID()
      const oldOrphan=`orphan-${marker}`,youngOrphan=`young-${marker}`,expiredInvite=randomBytes(32).toString('hex'),liveInvite=randomBytes(32).toString('hex')
      await admin.query(`INSERT INTO sentinel_identity.security_audit(action,user_id,success,occurred_at) VALUES ('retention.test',$1,true,now()-interval '366 days'),('retention.test',$1,true,now()-interval '364 days')`,[marker])
      await admin.query(`INSERT INTO sentinel_identity."user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,'Synthetic orphan',$1||'@example.test',false,now()-interval '9 days',now()),($2,'Synthetic young',$2||'@example.test',false,now()-interval '2 days',now())`,[oldOrphan,youngOrphan])
      await admin.query(`INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,created_at,expires_at) VALUES ($1,'expired@example.test',$3,'viewer',now()-interval '9 days',now()-interval '2 days'),($2,'live@example.test',$3,'viewer',now(),now()+interval '1 day')`,[expiredInvite,liveInvite,fixture.workspaceId])
      try{
        assert.equal((await admin.query("SELECT has_function_privilege('sentinel_identity_app','sentinel_identity.purge_identity_retention()','EXECUTE') AS ok")).rows[0].ok,true)
        assert.equal((await admin.query("SELECT has_function_privilege('sentinel_identity_app','sentinel_identity.claim_totp_code(text,text)','EXECUTE') AS ok")).rows[0].ok,true)
        assert.ok((await admin.query('SELECT sentinel_identity.purge_identity_retention() AS removed')).rows[0].removed>=3)
        assert.deepEqual((await admin.query("SELECT occurred_at>now()-interval '365 days' AS recent FROM sentinel_identity.security_audit WHERE user_id=$1",[marker])).rows,[{recent:true}],'audit older than a year goes, younger stays')
        assert.deepEqual((await admin.query('SELECT id FROM sentinel_identity."user" WHERE id=ANY($1) ORDER BY id',[[oldOrphan,youngOrphan]])).rows,[{id:youngOrphan}],'only unconfirmed accounts past the invitation lifetime go')
        assert.deepEqual((await admin.query('SELECT token_hash FROM sentinel_identity.signup_invites WHERE token_hash=ANY($1)',[[expiredInvite,liveInvite]])).rows.map(row=>row.token_hash.trim()),[liveInvite])
        for(const role of Object.keys(users))assert.equal((await admin.query('SELECT 1 FROM sentinel_identity."user" WHERE id=$1',[users[role].id])).rowCount,1,'confirmed members are never purged')
      } finally {
        await admin.query('DELETE FROM sentinel_identity.security_audit WHERE user_id=$1',[marker])
        await admin.query('DELETE FROM sentinel_identity."user" WHERE id=ANY($1)',[[oldOrphan,youngOrphan]])
        await admin.query('DELETE FROM sentinel_identity.signup_invites WHERE token_hash=ANY($1)',[[expiredInvite,liveInvite]])
      }
    })
    await t.test('refused sign-ins are counted by country per targeted workspace, never by address',async()=>{
      const geoFile=fileURLToPath(new URL('./fixtures/geo-country-synthetic.csv',import.meta.url))
      const geoGateway=createGateway({...env,SENTINEL_TRUSTED_IP_HEADER:'cf-connecting-ip',SENTINEL_GEO_COUNTRY_DB:geoFile,SENTINEL_INSTALLATION_OWNER_ID:users.admin.id})
      const other=randomUUID()
      // The membership revocation test leaves the analyst inactive; this test needs an active non-owner member.
      const analystMembership=(await admin.query('SELECT role,active FROM sentinel_identity.memberships WHERE user_id=$1',[users.analyst.id])).rows[0]
      await admin.query("UPDATE sentinel_identity.memberships SET role='analyst',active=true WHERE user_id=$1",[users.analyst.id])
      try{
        await admin.query('TRUNCATE sentinel_identity.auth_failure_origins')
        const owner=new Client(geoGateway);owner.cookies=(await signIn('admin')).cookies
        const analyst=new Client(geoGateway);analyst.cookies=(await signIn('analyst')).cookies
        let ready=false
        for(let attempt=0;attempt<60&&!ready;attempt++){await resetBudgets();ready=(await (await owner.request('/api/workspace/v1/attack-origins')).json()).data?.lookupConfigured===true;if(!ready)await new Promise(resolve=>setTimeout(resolve,50))}
        assert.equal(ready,true,'synthetic country data loads in the background')
        const attacker=new Client(geoGateway)
        for(let i=0;i<3;i++){await resetBudgets();assert.equal((await attacker.request('/api/auth/sign-in/email',{email:users.viewer.email,password:'wrong-password-for-test'},{'cf-connecting-ip':'192.0.2.10'})).status,401)}
        for(let i=0;i<2;i++){await resetBudgets();assert.equal((await attacker.request('/api/auth/sign-in/email',{email:`unknown-${i}@example.test`,password:'wrong-password-for-test'},{'cf-connecting-ip':'198.51.100.7'})).status,401)}
        // The counts are written after the answer is sent.
        for(let attempt=0;attempt<100&&Number((await admin.query('SELECT COALESCE(sum(failures),0) AS total FROM sentinel_identity.auth_failure_origins')).rows[0].total)<3;attempt++)await new Promise(resolve=>setTimeout(resolve,20))
        await admin.query("INSERT INTO sentinel_identity.auth_failure_origins(day,workspace_id,country,failures) VALUES (current_date,$1,'BR',50)",[other])
        assert.deepEqual((await admin.query("SELECT column_name FROM information_schema.columns WHERE table_schema='sentinel_identity' AND table_name='auth_failure_origins' ORDER BY ordinal_position")).rows.map(row=>row.column_name),['day','workspace_id','country','failures'],'no address column exists')
        assert.deepEqual((await admin.query("SELECT workspace_id,country,failures FROM sentinel_identity.auth_failure_origins WHERE workspace_id IS DISTINCT FROM $1 ORDER BY country",[other])).rows,[{workspace_id:fixture.workspaceId,country:'ZA',failures:3}],'attempts against unknown accounts belong to no workspace and are not stored')
        assert.equal((await admin.query("SELECT has_table_privilege('sentinel_identity_app','sentinel_identity.auth_failure_origins','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false,'the runtime reaches the counts only through fixed functions')
        await resetBudgets()
        const memberResponse=await analyst.request('/api/workspace/v1/attack-origins');const memberBody=await memberResponse.text()
        assert.equal(memberResponse.status,200,`analyst attack origins: ${memberResponse.status} ${memberBody.slice(0,300)}`)
        const member=JSON.parse(memberBody).data
        assert.equal(member.signInScope,'workspace')
        assert.deepEqual(member.countries.filter((row:{signInFailures:number})=>row.signInFailures>0),[{country:'ZA',sourceEvents:0,signInFailures:3}])
        assert.doesNotMatch(JSON.stringify(member),/BR|198\.51|192\.0/,'another workspace and raw addresses never appear')
        await resetBudgets()
        const ownerResponse=await owner.request('/api/workspace/v1/attack-origins');const ownerBody=await ownerResponse.text()
        assert.equal(ownerResponse.status,200,`owner attack origins: ${ownerResponse.status} ${ownerBody.slice(0,300)}`)
        const ownerView=JSON.parse(ownerBody).data
        assert.equal(ownerView.signInScope,'workspace','the owner sees workspace counts here, so a workspace report never carries other tenants')
        assert.deepEqual(ownerView.countries.filter((row:{signInFailures:number})=>row.signInFailures>0),[{country:'ZA',sourceEvents:0,signInFailures:3}])
        assert.doesNotMatch(JSON.stringify(ownerView),/BR/,'another workspace never appears, even for the owner')
      } finally {
        await admin.query('UPDATE sentinel_identity.memberships SET role=$2,active=$3 WHERE user_id=$1',[users.analyst.id,analystMembership.role,analystMembership.active])
        await admin.query('TRUNCATE sentinel_identity.auth_failure_origins')
        await geoGateway.close()
      }
    })
    await t.test('every member can report a bug and only the installation owner can read reports',async()=>{
      const ownerGateway=createGateway({...env,SENTINEL_INSTALLATION_OWNER_ID:users.admin.id})
      try{
        await admin.query('TRUNCATE sentinel_identity.bug_reports')
        const report={page:'overview',summary:'<script>alert(1)</script> chart is empty',details:'Opened Overview.\nThe chart stayed empty.'}
        assert.equal((await new Client(ownerGateway).request('/api/feedback/v1/bug-reports',report)).status,401)
        const viewer=new Client(ownerGateway);viewer.cookies=(await signIn('viewer')).cookies
        assert.equal((await viewer.request('/api/feedback/v1/bug-reports',report,{origin:'https://attacker.example'})).status,403)
        assert.equal((await viewer.request('/api/feedback/v1/bug-reports',{...report,details:'token='+'A'.repeat(43)})).status,400)
        assert.equal((await viewer.request('/api/feedback/v1/bug-reports',{...report,details:'x'.repeat(5000)})).status,413)
        assert.equal((await viewer.request('/api/feedback/v1/bug-reports',report)).status,201)
        assert.equal((await viewer.request('/api/installation/v1/bug-reports')).status,403)
        assert.equal((await viewer.request('/api/installation/v1/bug-reports',undefined,{},'GET')).status,403)
        assert.equal((await admin.query("SELECT has_table_privilege('sentinel_identity_app','sentinel_identity.bug_reports','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false)
        assert.equal((await admin.query("SELECT confdeltype FROM pg_constraint WHERE conrelid='sentinel_identity.bug_reports'::regclass AND contype='f'")).rows[0].confdeltype,'c','a deleted account takes its reports with it')
        await admin.query("INSERT INTO sentinel_identity.bug_reports(user_id,page,summary,details) SELECT $1,'other','Synthetic cap filler','' FROM generate_series(1,4)",[users.viewer.id])
        await resetBudgets()
        const capped=await viewer.request('/api/feedback/v1/bug-reports',report)
        assert.equal(capped.status,429);assert.equal((await capped.json()).error.code,'BUG_REPORT_LIMIT')
        const owner=new Client(ownerGateway);owner.cookies=(await signIn('admin')).cookies
        const listed=await owner.request('/api/installation/v1/bug-reports')
        assert.equal(listed.status,200);assert.equal(listed.headers.get('cache-control'),'no-store')
        const rows=(await listed.json()).data
        assert.equal(rows.length,5)
        const mine=rows.find((row:{page:string})=>row.page==='overview')
        assert.equal(mine.summary,report.summary,'stored as plain text; the browser escapes it')
        assert.equal(mine.reporterEmail,users.viewer.email)
        assert.equal(mine.workspaceId,fixture.workspaceId)
        await resetBudgets()
        assert.equal((await owner.request('/api/installation/v1/bug-reports')).status,200)
        const defaultOwner=new Client();defaultOwner.cookies=owner.cookies
        assert.equal((await defaultOwner.request('/api/installation/v1/bug-reports')).status,404,'no owner configured means no owner route')
        await admin.query(`UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval '6 minutes' WHERE "userId"=$1`,[users.admin.id])
        const stale=await owner.request('/api/installation/v1/bug-reports')
        assert.equal(stale.status,403);assert.equal((await stale.json()).error.code,'FRESH_MFA_REQUIRED')
        await admin.query("UPDATE sentinel_identity.bug_reports SET created_at=now()-interval '181 days' WHERE page='other'")
        assert.ok((await admin.query('SELECT sentinel_identity.purge_dashboard_retention() AS removed')).rows[0].removed>=4)
        assert.equal((await admin.query('SELECT count(*)::int AS count FROM sentinel_identity.bug_reports')).rows[0].count,1)
      } finally {
        await admin.query('TRUNCATE sentinel_identity.bug_reports')
        await ownerGateway.close()
      }
    })
    await t.test('password changes and offline MFA recovery revoke sessions',async()=>{
      const a=await signIn('viewer'),b=await signIn('viewer');const user=users.viewer
      const next=randomBytes(24).toString('base64url')
      const realFetch=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('The leaked password list is not asked in tests')}
      try{assert.equal((await a.request('/api/auth/change-password',{currentPassword:user.password,newPassword:next,revokeOtherSessions:false})).status,200)}finally{globalThis.fetch=realFetch}
      assert.equal((await b.request('/api/workspace/v1/summary')).status,401)
      await resetBudgets();assert.equal((await new Client().request('/api/auth/sign-in/email',{email:user.email,password:user.password})).ok,false)
      user.password=next;const recovered=await signIn('viewer')
      await admin.query(`INSERT INTO sentinel_identity.verification(id,identifier,value,"expiresAt") VALUES($1,'synthetic-pending-reset',$2,now()+interval '1 hour')`,[randomUUID(),user.id])
      await operator('reset-password',{email:user.email,password:next,resetMfa:true})
      assert.equal((await recovered.request('/api/workspace/v1/summary')).status,401)
      assert.equal((await admin.query('SELECT 1 FROM sentinel_identity.verification WHERE value=$1',[user.id])).rowCount,0,'an operator reset voids reset links already sent')
      assert.equal((await admin.query('SELECT "twoFactorEnabled" FROM sentinel_identity."user" WHERE id=$1',[user.id])).rows[0].twoFactorEnabled,false)
      await resetBudgets();const fresh=new Client();assert.equal((await fresh.request('/api/auth/sign-in/email',{email:user.email,password:next})).status,200)
      assert.equal((await fresh.request('/api/workspace/v1/summary')).status,403)
    })
    await t.test('membership in a different workspace cannot unlock this installation',async()=>{
      const client=await signIn('admin');const other=randomUUID()
      await admin.query('INSERT INTO public.workspaces(id,name) VALUES ($1,$2)',[other,'Foreign identity scope'])
      await admin.query("INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES ($1,$2,'admin')",[users.admin.id,other])
      await admin.query('UPDATE sentinel_identity.memberships SET active=false WHERE user_id=$1 AND workspace_id=$2',[users.admin.id,fixture.workspaceId])
      try{assert.equal((await client.request('/api/workspace/v1/summary')).status,403)}finally{await admin.query('UPDATE sentinel_identity.memberships SET active=true WHERE user_id=$1 AND workspace_id=$2',[users.admin.id,fixture.workspaceId])}
    })
    await t.test('per-client and per-account auth budgets stop one client from locking everyone out',async()=>{
      // Budgets are counted per database-clock minute, so each counting run must not straddle a minute boundary.
      const trusted=createGateway({...env,SENTINEL_TRUSTED_IP_HEADER:'cf-connecting-ip'})
      const attempt=(ip:string,email:string)=>new Client(trusted).request('/api/auth/sign-in/email',{email,password:'not-the-password-123'},{'cf-connecting-ip':ip})
      await freshMinute()
      await admin.query("INSERT INTO sentinel_identity.request_budget(bucket,started_at,attempts) VALUES ('stale-synthetic-bucket',now()-interval '1 hour',1)")
      assert.equal((await attempt('203.0.113.50','flood-sweep@example.test')).status,401)
      assert.equal((await admin.query("SELECT count(*) FROM sentinel_identity.request_budget WHERE bucket='stale-synthetic-bucket'")).rows[0].count,'0','expired budget rows are swept so distinct clients cannot grow the table forever')
      for(let i=0;i<19;i++)assert.equal((await attempt('203.0.113.50',`flood-${i}@example.test`)).status,401)
      const accountRows=(await admin.query('SELECT count(*) FROM sentinel_identity.request_budget')).rows[0].count
      assert.equal((await attempt('203.0.113.50','flood-final@example.test')).status,429,'the flooding client is limited')
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.request_budget')).rows[0].count,accountRows,'a refused client creates no account budget rows')
      const other=await new Client(trusted).request('/api/auth/sign-in/email',{email:users.admin.email,password:users.admin.password},{'cf-connecting-ip':'198.51.100.20'})
      assert.equal(other.status,200,'a different client can still sign in')
      await resetBudgets();await freshMinute()
      for(let i=0;i<10;i++)assert.equal((await attempt('192.0.2.66',users.viewer.email)).status,401)
      assert.equal((await attempt('192.0.2.66',users.viewer.email)).status,429,'one network is capped per account')
      const victim=await new Client(trusted).request('/api/auth/sign-in/email',{email:users.viewer.email,password:users.viewer.password},{'cf-connecting-ip':'198.51.100.77'})
      assert.equal(victim.status,200,'guessing from another network does not lock the account owner out')
      await resetBudgets();await freshMinute()
      await admin.query('TRUNCATE sentinel_identity.password_failures')
      // The daily limit is lower than the limit for a minute, so it is cleared once to reach the second one.
      for(let i=0;i<60;i++){if(i===40)await admin.query('TRUNCATE sentinel_identity.password_failures');assert.equal((await attempt(`10.${Math.floor(i/250)}.${i%250}.9`,users.analyst.email)).status,401)}
      assert.equal((await attempt('10.9.9.9',users.analyst.email)).status,429,'distributed guessing against one account is capped')
      await admin.query('TRUNCATE sentinel_identity.password_failures')
      await resetBudgets();await freshMinute()
      const forged=(ip:string)=>new Client().request('/api/auth/sign-in/email',{email:`forged-${ip}@example.test`,password:'not-the-password-123'},{'cf-connecting-ip':ip})
      for(let i=0;i<30;i++)assert.equal((await forged(`192.0.2.${i+1}`)).status,401)
      assert.equal((await forged('192.0.2.200')).status,429,'without the trusted setting a forged header earns no separate allowance')
    })
    await t.test('shared auth budget rejects exhausted routes and security audit retains attribution',async()=>{
      const bucket=createHash('sha256').update('/sign-in/email').digest('hex')
      await admin.query("INSERT INTO sentinel_identity.request_budget(bucket,started_at,attempts) VALUES ($1,date_trunc('minute',now()),30)",[bucket])
      const response=await new Client().request('/api/auth/sign-in/email',{email:users.admin.email,password:users.admin.password})
      assert.equal(response.status,429);assert.equal((await response.json()).error.code,'RATE_LIMITED')
      const entries=(await admin.query('SELECT action,user_id,success FROM sentinel_identity.security_audit')).rows
      assert.ok(entries.some(r=>r.action==='mfa.verified'&&r.user_id===users.admin.id&&r.success))
      assert.ok(entries.some(r=>r.action==='workspace.denied'&&r.user_id===users.viewer.id&&!r.success))
      assert.ok(entries.some(r=>r.action==='operator.reset-password'&&r.user_id===users.viewer.id&&r.success))
    })
    if(process.env.SENTINEL_BROWSER_AUDIT==='true')await t.test('standalone account browser workflow and readable mobile viewport',async()=>{
      const password=randomBytes(24).toString('base64url');const email='browser@example.test';await operator('provision',{email,name:'Browser fixture',password,role:'viewer'})
      const input=join(fixture.temp,'browser.json');const control=join(fixture.temp,'browser-control')
      await writeFile(input,JSON.stringify({email,password,control}),{mode:0o600})
      const completed=new Set<string>();let applying=false;let controlFailure:unknown
      const timer=setInterval(()=>{void (async()=>{
        if(applying)return;applying=true
        try{
          const action=await readFile(control,'utf8').catch(()=>'')
          if(completed.has(action)||!['empty','lock'].includes(action))return
          if(action==='empty'){
            const client=await admin.connect()
            try{await client.query('BEGIN');for(const table of ['cases','findings','events'])await client.query(`DELETE FROM public.${table} WHERE workspace_id=$1`,[fixture.workspaceId]);await client.query('COMMIT')}catch{await client.query('ROLLBACK');throw new Error('Synthetic empty-state setup failed')}finally{client.release()}
          }else{
            // Test-only fixed window prevents a legitimate minute rollover between429 and reload.
            await admin.query(`UPDATE sentinel_identity.workspace_budget SET window_start=date_trunc('minute',now())+interval '1 minute',attempts=1 WHERE workspace_id=$1 AND user_id=(SELECT id FROM sentinel_identity."user" WHERE email=$2) AND kind='read'`,[fixture.workspaceId,email])
          }
          completed.add(action);await writeFile(control+'.ack',action,{mode:0o600})
        }catch(error){controlFailure=error}finally{applying=false}
      })()},50)

      const runtime={...env} as Record<string,string|undefined>;delete runtime.DATABASE_ADMIN_URL;delete runtime.SENTINEL_APP_PASSWORD;delete runtime.SENTINEL_AUTH_RUNTIME_PASSWORD;delete runtime.DATABASE_ADMIN_ALLOW_LOCAL_INSECURE
      const child=spawn(process.execPath,['build/server/node.js'],{env:{...runtime,SENTINEL_PORT:new URL(origin).port},stdio:'ignore'})
      try {
        let ready=false;for(let i=0;i<50;i++){try{ready=(await fetch(origin+'/api/v1/health')).ok}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100))}assert.ok(ready,'standalone server must start')
        const result=await new Promise<{stdout:string}>((resolve,reject)=>execFile(process.env.SENTINEL_TEST_PYTHON??'python3',['scripts/identity_browser_audit.py'],{env:{...process.env,VEYCORD_AUDIT_URL:origin,SENTINEL_IDENTITY_FIXTURE:input},timeout:45000},(error,stdout)=>error?reject(error):resolve({stdout})));assert.match(result.stdout,/"passed": true/);if(controlFailure)throw controlFailure
      } finally{clearInterval(timer);child.kill('SIGTERM');await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve())})}
    })
  } finally{await gateway.close();await fixture.close()}
})
