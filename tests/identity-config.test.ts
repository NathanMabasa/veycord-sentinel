import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile, chmod, symlink, link, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { identityConfig, identityPoolOptions } from '../server/identity/config.js'
import { PostgresStore } from '../server/storage/postgres-store.js'
import { createAdminPool } from '../db/admin-connection.js'
import { readOperatorInput } from '../db/identity/private-input.js'
import { signupCookieName, signupNonce } from '../server/identity/service.js'

const env = { SENTINEL_AUTH_ENABLED:'true', SENTINEL_AUTH_ORIGIN:'https://sentinel.example.test', SENTINEL_AUTH_SECRET:'a'.repeat(48), SENTINEL_AUTH_DATABASE_URL:'postgresql://identity:fixture@db.example.test/app?sslmode=verify-full', SENTINEL_WORKSPACE_ID:'00000000-0000-4000-8000-000000000001' }
test('identity configuration fails closed for malformed origins, workspace identifiers and secrets',()=>{
  assert.equal(identityConfig({}),null)
  assert.equal(identityConfig({...env,SENTINEL_AUTH_ENABLED:'false'}),null)
  assert.equal(identityConfig(env)?.origin,env.SENTINEL_AUTH_ORIGIN)
  for(const value of ['https://sentinel.example.test/path','https://user@sentinel.example.test','https://sentinel.example.test?x=1','http://sentinel.example.test']) assert.throws(()=>identityConfig({...env,SENTINEL_AUTH_ORIGIN:value}))
  for(const value of ['-'.repeat(36),'a'.repeat(36),'not-a-uuid']) assert.throws(()=>identityConfig({...env,SENTINEL_WORKSPACE_ID:value}))
  assert.throws(()=>identityConfig({...env,SENTINEL_API_TOKEN:env.SENTINEL_AUTH_SECRET}))
  assert.throws(()=>identityConfig({...env,SENTINEL_AUTH_ENABLED:'yes'}))
  assert.throws(()=>identityConfig({...env,SENTINEL_AUTH_SECRET:'short'}))
})
test('identity origin policy is independent from explicit loopback database policy',()=>{
  const localDatabaseEnv={...env,SENTINEL_AUTH_DATABASE_URL:'postgresql://identity:fixture@127.0.0.1:54329/app?sslmode=disable',SENTINEL_ALLOW_LOCAL_DATABASE:'true'}
  const config=identityConfig({...localDatabaseEnv,SENTINEL_AUTH_ALLOW_LOCAL:'false'})!
  assert.equal(config.origin,'https://sentinel.example.test')
  assert.equal(config.local,true)
  assert.throws(()=>identityConfig({...localDatabaseEnv,SENTINEL_AUTH_ORIGIN:'http://127.0.0.1:8787',SENTINEL_AUTH_ALLOW_LOCAL:'false'}))
  assert.doesNotThrow(()=>identityConfig({...localDatabaseEnv,SENTINEL_AUTH_ORIGIN:'http://127.0.0.1:8787',SENTINEL_AUTH_ALLOW_LOCAL:'true'}))
  assert.throws(()=>identityConfig({...env,SENTINEL_AUTH_DATABASE_URL:localDatabaseEnv.SENTINEL_AUTH_DATABASE_URL,SENTINEL_AUTH_ALLOW_LOCAL:'true'}))
})
test('identity database connections require explicit loopback or verified TLS and fixed search path',()=>{
  for(const query of ['sslmode=require','sslmode=disable','sslmode=verify-full&options=x','sslmode=verify-full&sslrootcert=/tmp/x']) assert.throws(()=>identityPoolOptions(`postgresql://identity:fixture@db.example.test/app?${query}`,true))
  assert.throws(()=>identityPoolOptions('postgresql://identity:fixture@127.0.0.1/app',false))
  const local=identityPoolOptions('postgresql://identity:fixture@127.0.0.1/app',true)
  assert.equal(local.ssl,false)
  assert.equal(local.options,'-c search_path=sentinel_identity')
  assert.deepEqual(identityPoolOptions(env.SENTINEL_AUTH_DATABASE_URL,false).ssl,{rejectUnauthorized:true})
})
test('operator input rejects world-readable, oversized and linked files using the opened descriptor',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sentinel-input-'))
  try {
    const file=join(dir,'input.json');await writeFile(file,'{"synthetic":true}',{mode:0o600})
    assert.equal(await readOperatorInput(file),'{"synthetic":true}')
    await chmod(file,0o644);await assert.rejects(readOperatorInput(file));await chmod(file,0o600)
    await symlink(file,join(dir,'symlink'));await assert.rejects(readOperatorInput(join(dir,'symlink')))
    await link(file,join(dir,'hardlink'));await assert.rejects(readOperatorInput(file));await rm(join(dir,'hardlink'))
    await writeFile(file,'x'.repeat(4097));await assert.rejects(readOperatorInput(file))
    await assert.rejects(readOperatorInput(dir))
  } finally {await rm(dir,{recursive:true,force:true})}
})

test('connection-string overrides cannot redirect loopback or weaken TLS in any database role',()=>{
  const variants=['ssl=no-verify','ssl=0','host=remote.example.test','port=6543','user=postgres','password=other','max=999','uselibpqcompat=true','sslmode=disable','options=-c%20search_path=public']
  for(const extra of variants){
    const url=`postgresql://identity:fixture@127.0.0.1/app?sslmode=disable&${extra}`
    assert.throws(()=>identityPoolOptions(url,true))
    assert.throws(()=>new PostgresStore({connectionString:url,workspaceId:env.SENTINEL_WORKSPACE_ID,allowLocalInsecure:true}))
    if(!extra.startsWith('options='))assert.throws(()=>createAdminPool(url,true))
  }
})

test('open sign-up is off by default and needs email confirmation, a bot check and a bounded daily cap',()=>{
  const delivery={SENTINEL_CLOUDFLARE_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',SENTINEL_CLOUDFLARE_EMAIL_TOKEN:'synthetic-email-token-0000000',SENTINEL_EMAIL_FROM:'accounts@veycordsentinel.com',SENTINEL_TURNSTILE_SITE_KEY:'synthetic_site_key_000000',SENTINEL_TURNSTILE_SECRET:'synthetic_turnstile_secret_000'}
  assert.equal(identityConfig(env)?.openSignup,null)
  assert.equal(identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'false'})?.openSignup,null)
  assert.deepEqual(identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true'})?.openSignup,{dailyLimit:50})
  assert.deepEqual(identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true',SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:'200'})?.openSignup,{dailyLimit:200})
  assert.throws(()=>identityConfig({...env,SENTINEL_OPEN_SIGNUP:'true'}),'open sign-up without email confirmation and Turnstile fails closed')
  assert.throws(()=>identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'yes'}))
  assert.equal(identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'',SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:''})?.openSignup,null,'empty values count as unset')
  assert.deepEqual(identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true',SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:'1000'})?.openSignup,{dailyLimit:1000})
  for(const limit of ['0','-1','1001','10000','12abc','1e3'])assert.throws(()=>identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP:'true',SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:limit}),limit)
  assert.throws(()=>identityConfig({...env,...delivery,SENTINEL_OPEN_SIGNUP_DAILY_LIMIT:'20'}),'a cap without open sign-up is a configuration mistake')
})

test('sign-up browser cookie uses the __Host- prefix on HTTPS and ignores duplicated or wrong-name copies',()=>{
  const nonce='a'.repeat(43),other='b'.repeat(43)
  const withCookie=(cookie:string)=>new Request('https://sentinel.example.test/api/auth/confirm-email',{headers:{cookie}})
  assert.equal(signupCookieName('https://sentinel.example.test'),'__Host-veycord_signup')
  assert.equal(signupCookieName('http://localhost:5173'),'veycord_signup')
  assert.equal(signupNonce(withCookie(`theme=dark; __Host-veycord_signup=${nonce}`),'https://sentinel.example.test'),nonce)
  assert.equal(signupNonce(withCookie(`veycord_signup=${nonce}`),'https://sentinel.example.test'),null,'the unprefixed name is not accepted on HTTPS')
  assert.equal(signupNonce(withCookie(`veycord_signup=${nonce}`),'http://localhost:5173'),nonce)
  assert.equal(signupNonce(withCookie(`__Host-veycord_signup=${nonce}; __Host-veycord_signup=${other}`),'https://sentinel.example.test'),null)
  assert.equal(signupNonce(withCookie(`__Host-veycord_signup=${nonce};__Host-veycord_signup=${nonce}`),'https://sentinel.example.test'),null)
  assert.equal(signupNonce(withCookie(`veycord_signup=${nonce}; veycord_signup=${nonce}`),'http://localhost:5173'),null)
  assert.equal(signupNonce(withCookie('__Host-veycord_signup=short'),'https://sentinel.example.test'),null)
})
