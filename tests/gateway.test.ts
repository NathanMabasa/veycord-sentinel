import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../server/gateway.js'

test('private routes fail closed by default while public fixtures remain separate',async()=>{
  const gateway=createGateway({})
  assert.equal((await gateway.fetch(new Request('http://localhost/api/private/v1/summary'))).status,404)
  assert.equal((await gateway.fetch(new Request('http://localhost/api/v1/health'))).status,200)
  assert.equal((await gateway.fetch(new Request('http://localhost/api/collector/v1/events', {method:'POST'}))).status,503)
  for(const path of ['/api/session/v1','/api/auth/sign-in/email','/api/workspace/v1/summary']){
    const response=await gateway.fetch(new Request('http://localhost'+path));assert.equal(response.status,503)
    assert.equal((await response.json()).error.code,'AUTH_DISABLED')
  }
  await gateway.close()
})
test('enabling private mode requires complete server-only configuration and verified TLS',()=>{
  assert.throws(()=>createGateway({SENTINEL_COLLECTOR_ENABLED:'true'}))
  assert.throws(()=>createGateway({SENTINEL_COLLECTOR_ENABLED:'yes'}))
  for(const env of [{SENTINEL_PRIVATE_ENABLED:'yes'},{SENTINEL_PRIVATE_ENABLED:'true'},{SENTINEL_PRIVATE_ENABLED:'true',DATABASE_URL:'postgresql://sentinel_app:fixture@db.example.test/db?sslmode=disable',SENTINEL_WORKSPACE_ID:'00000000-0000-4000-8000-000000000001',SENTINEL_API_TOKEN:'a'.repeat(48)}]) assert.throws(()=>createGateway(env))
})
test('hosted-style config can keep the operator service-key API disabled',async()=>{
  const gateway=createGateway({SENTINEL_PRIVATE_ENABLED:'true',SENTINEL_OPERATOR_API_ENABLED:'false',DATABASE_URL:'postgresql://sentinel_app:fixture@127.0.0.1:54329/veycord?sslmode=disable',SENTINEL_ALLOW_LOCAL_DATABASE:'true',SENTINEL_WORKSPACE_ID:'00000000-0000-4000-8000-000000000001',SENTINEL_API_TOKEN:'A'.repeat(48)})
  const response=await gateway.fetch(new Request('http://localhost/api/private/v1/summary'))
  assert.equal(response.status,404)
  assert.equal((await response.json()).error.code,'NOT_FOUND')
  await gateway.close()
})
test('the operator service-key API stays off when its setting is missing',async()=>{
  const gateway=createGateway({SENTINEL_PRIVATE_ENABLED:'true',DATABASE_URL:'postgresql://sentinel_app:fixture@127.0.0.1:54329/veycord?sslmode=disable',SENTINEL_ALLOW_LOCAL_DATABASE:'true',SENTINEL_WORKSPACE_ID:'00000000-0000-4000-8000-000000000001',SENTINEL_API_TOKEN:'A'.repeat(48)})
  const response=await gateway.fetch(new Request('http://localhost/api/private/v1/summary'))
  assert.equal(response.status,404)
  await gateway.close()
})
