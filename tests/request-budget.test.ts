import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetBuckets, clientNetworks, BUDGET_LIMITS } from '../server/identity/request-budget.js'
import { identityConfig } from '../server/identity/config.js'

const env = { SENTINEL_AUTH_ENABLED:'true', SENTINEL_AUTH_ORIGIN:'https://sentinel.example.test', SENTINEL_AUTH_SECRET:'a'.repeat(48), SENTINEL_AUTH_DATABASE_URL:'postgresql://identity:fixture@db.example.test/app?sslmode=verify-full', SENTINEL_WORKSPACE_ID:'00000000-0000-4000-8000-000000000001' }

test('client networks accept one valid address and count IPv6 by /64 and /48',()=>{
  assert.deepEqual(clientNetworks('203.0.113.7'),['203.0.113.7'])
  assert.deepEqual(clientNetworks(' 203.0.113.7 '),['203.0.113.7'])
  for(const mapped of ['::ffff:203.0.113.7','::ffff:cb00:7107','0:0:0:0:0:ffff:203.0.113.7']) assert.deepEqual(clientNetworks(mapped),['203.0.113.7'],mapped)
  assert.deepEqual(clientNetworks('2001:db8:1:2::1'),clientNetworks('2001:db8:1:2:ffff:ffff:ffff:ffff'),'one /64 is one client')
  assert.deepEqual(clientNetworks('2001:0DB8:0001:0002::1'),clientNetworks('2001:db8:1:2::9'),'spelling variations cannot split a /64')
  const [narrow,wide]=clientNetworks('2001:db8:1:2::1')!,[otherNarrow,otherWide]=clientNetworks('2001:db8:1:3::1')!
  assert.notEqual(narrow,otherNarrow);assert.equal(wide,otherWide,'addresses in one /48 share the wider budget')
  for(const value of [null,'','not-an-ip','203.0.113.7, 198.51.100.1','999.1.1.1','1'.repeat(80)]) assert.equal(clientNetworks(value),null)
})

test('trusted clients have no route-wide limit and accounts are limited per network and overall',()=>{
  const untrusted=budgetBuckets('/sign-in/email',null,'Someone@Example.test')
  assert.deepEqual(untrusted.map(b=>[b.phase,b.limit]),[['client',BUDGET_LIMITS.globalUntrusted],['account',BUDGET_LIMITS.accountFromNetwork]])
  const trusted=budgetBuckets('/sign-in/email',['203.0.113.7'],'Someone@Example.test')
  assert.deepEqual(trusted.map(b=>[b.phase,b.limit]),[['client',BUDGET_LIMITS.network],['account',BUDGET_LIMITS.accountFromNetwork],['account',BUDGET_LIMITS.account]])
  const v6=budgetBuckets('/sign-in/email',clientNetworks('2001:db8:1:2::1'),null)
  assert.deepEqual(v6.map(b=>b.limit),[BUDGET_LIMITS.network,BUDGET_LIMITS.wideNetwork])
  assert.equal(budgetBuckets('/sign-in/email',['203.0.113.7'],'someone@example.test ')[2].key,trusted[2].key,'account keys ignore case and whitespace')
  const elsewhere=budgetBuckets('/sign-in/email',['198.51.100.1'],'someone@example.test')
  assert.notEqual(elsewhere[1].key,trusted[1].key,'an attacker network cannot use up the victim network allowance')
  assert.equal(elsewhere[2].key,trusted[2].key)
  assert.notEqual(budgetBuckets('/sign-up/email',['203.0.113.7'],null)[0].key,trusted[0].key,'each route has its own network budget')
  assert.equal(budgetBuckets('/two-factor/verify-totp',['203.0.113.7'],'x@example.test').length,1,'MFA routes have no account budget')
  for(const email of [undefined,42,'','a'.repeat(255)]) assert.equal(budgetBuckets('/sign-in/email',null,email).length,1)
  assert.ok(trusted.every(b=>/^[a-f0-9]{64}$/.test(b.key)),'keys never store raw addresses or emails')
})

test('a trusted client address header is opt-in and refused when the origin is network reachable',()=>{
  assert.equal(identityConfig(env)?.trustedIpHeader,null)
  assert.equal(identityConfig({...env,SENTINEL_TRUSTED_IP_HEADER:'cf-connecting-ip'})?.trustedIpHeader,'cf-connecting-ip')
  for(const value of ['x-forwarded-for','x-real-ip','CF-Connecting-IP ','true']) assert.throws(()=>identityConfig({...env,SENTINEL_TRUSTED_IP_HEADER:value}))
  assert.throws(()=>identityConfig({...env,SENTINEL_TRUSTED_IP_HEADER:'cf-connecting-ip',SENTINEL_ALLOW_NETWORK_BIND:'true'}))
})
