import assert from 'node:assert/strict'
import test from 'node:test'
import { COLLECTOR_CONCURRENCY, WORKSPACE_CONCURRENCY, FAILED_TOKENS_PER_NETWORK, FAILED_TOKENS_PER_WIDE_NETWORK, createCollectorApi, type CollectorOptions, type CollectorStore } from '../server/collector-api.js'
import { newCollectorToken, collectorTokenHash, CollectorDeniedError } from '../server/collector-contract.js'

const event = { eventId:'test-1',timestamp:'2026-11-02T10:00:00Z',source:'linux-auth',host:'lab-01',event:'Synthetic login',severity:'low' }
function fixture(overrides: Partial<CollectorStore> = {}, options: CollectorOptions = {}) {
  let ingested = 0
  const app = createCollectorApi({
    resolveCollectorWorkspace:async()=> '00000000-0000-4000-8000-000000000001',
    runInWorkspace:async(_workspaceId,operation)=>operation(),
    authorizeCollector:async()=>({allowed:true,source:'linux-auth',id:'synthetic-id'}),
    ingestFromCollector:async()=>{ingested++;return {accepted:1,duplicates:0,findings:0}},
    ...overrides,
  }, undefined, options)
  const token = newCollectorToken()
  const send = (path='/events', init: RequestInit = {}) => app.request(`http://localhost/api/collector/v1${path}`, {
    method:'POST',body:JSON.stringify({events:[event]}),...init,
    headers:{authorization:`Bearer ${token}`,'content-type':'application/json',...init.headers},
  })
  return {app,send,token,ingested:()=>ingested}
}

test('collector accepts canonical JSON only, returns no-store metadata and does not expose a read API',async()=>{
  const f=fixture()
  assert.equal((await f.send()).status,202)
  for(const path of ['/summary','/cases','/events/1','/%65vents','/events/']) assert.equal((await f.send(path)).status,404)
  for(const method of ['GET','HEAD','PUT','DELETE']) {
    const r=await f.send('/events',{method,body:undefined})
    assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'POST')
  }
  const r=await f.send();assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-content-type-options'),'nosniff')
  assert.equal(f.ingested(),2)
})

test('collector rejects operator/session/query credentials, malformed bodies and compressed payloads',async()=>{
  const f=fixture()
  for(const headers of [{authorization:''},{authorization:'Bearer '+'a'.repeat(48)},{authorization:`Bearer ${newCollectorToken()}, Bearer bad`}]) assert.equal((await f.send('/events',{headers})).status,401)
  for(const headers of [{origin:'http://localhost'},{cookie:'session=synthetic'}] as Record<string,string>[]) assert.equal((await f.send('/events',{headers})).status,400)
  assert.equal((await f.send('/events?token=synthetic')).status,400)
  for(const body of ['not json',JSON.stringify({events:[]}),JSON.stringify({events:[event],workspaceId:'other'}),JSON.stringify({events:Array(101).fill(event)})]) assert.equal((await f.send('/events',{body})).status,400)
  assert.equal((await f.send('/events',{headers:{'content-type':'text/plain'}})).status,400)
  assert.equal((await f.send('/events',{headers:{'content-length':'invalid'}})).status,400)
  assert.equal((await f.send('/events',{headers:{'content-encoding':'gzip'}})).status,413)
  assert.equal((await f.send('/events',{body:'x'.repeat(262145)})).status,413)
  assert.equal((await f.send('/events',{body:'x'.repeat(262145),headers:{'content-length':'1'}})).status,413)
  assert.equal((await f.send('/events',{headers:{'content-length':'1'}})).status,400)
  assert.equal(f.ingested(),0)
})

test('collector fails closed on absent/revoked credentials, quota and database errors without reflecting secrets',async()=>{
  assert.equal((await fixture({authorizeCollector:async()=>null}).send()).status,401)
  assert.equal((await fixture({ingestFromCollector:async()=>{throw new CollectorDeniedError()}}).send()).status,401)
  const limited=await fixture({authorizeCollector:async()=>({allowed:false,retryAfterSeconds:42})}).send()
  assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'42')
  const f=fixture({authorizeCollector:async()=>{throw new Error('private database password')}})
  const r=await f.send();assert.equal(r.status,503);assert.ok(!(await r.text()).includes('password'))
  assert.notEqual(collectorTokenHash(f.token),f.token)
})

test('collector concurrency is bounded per workspace and capacity is released when requests fail',async()=>{
  let release!:()=>void
  const pending=new Promise<void>(r=>{release=r})
  const workspaceOf=new Map<string,string>()
  const f=fixture({
    resolveCollectorWorkspace:async(hash)=>workspaceOf.get(hash)??'00000000-0000-4000-8000-000000000001',
    authorizeCollector:async(hash)=>{if(workspaceOf.get(hash)==='00000000-0000-4000-8000-000000000002')return {allowed:true,source:'linux-auth',id:'synthetic-id'};await pending;return null},
  })
  const tokenFor=(workspace:string)=>{const token=newCollectorToken();workspaceOf.set(collectorTokenHash(token),workspace);return token}
  const sendAs=(token:string)=>f.send('/events',{headers:{authorization:`Bearer ${token}`}})
  const requests=Array.from({length:WORKSPACE_CONCURRENCY},()=>f.send())
  await new Promise(r=>setImmediate(r))
  const busy=await f.send();assert.equal(busy.status,503);assert.equal(busy.headers.get('retry-after'),'1')
  assert.equal((await sendAs(tokenFor('00000000-0000-4000-8000-000000000002'))).status,202)
  for(let i=WORKSPACE_CONCURRENCY;i<COLLECTOR_CONCURRENCY;i++)requests.push(sendAs(tokenFor(`00000000-0000-4000-8000-00000000010${i}`)))
  await new Promise(r=>setImmediate(r))
  assert.equal((await sendAs(tokenFor('00000000-0000-4000-8000-000000000099'))).status,503)
  release();assert.ok((await Promise.all(requests)).every(r=>r.status===401))
  assert.equal((await f.send()).status,401)
})

test('unauthenticated workspace lookups share the global receiver cap and release it after the lookup',async()=>{
  let release!:()=>void
  const pending=new Promise<void>(r=>{release=r})
  let blocking=true
  const f=fixture({resolveCollectorWorkspace:async()=>{if(blocking)await pending;return null}})
  const lookups=Array.from({length:COLLECTOR_CONCURRENCY},()=>f.send())
  await new Promise(r=>setImmediate(r))
  const busy=await f.send();assert.equal(busy.status,503);assert.equal(busy.headers.get('retry-after'),'1')
  blocking=false;release();assert.ok((await Promise.all(lookups)).every(r=>r.status===401))
  assert.equal((await f.send()).status,401)
})

test('a stalled collector body is cut off after three seconds and frees its workspace slot',async()=>{
  const f=fixture()
  const stalled=()=>f.send('/events',{body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"events":['))}}),duplex:'half'} as RequestInit)
  const started=Date.now()
  const [first,second]=await Promise.all([stalled(),stalled()])
  assert.equal(first.status,408);assert.equal(second.status,408)
  assert.ok(Date.now()-started<4_500)
  assert.equal((await f.send()).status,202)
})

test('collector tenant is derived from the presented credential and only then enters tenant context',async()=>{
  const workspaceId='00000000-0000-4000-8000-000000000123';let scoped=''
  const f=fixture({resolveCollectorWorkspace:async()=>workspaceId,runInWorkspace:async(id,operation)=>{scoped=id;return operation()}})
  assert.equal((await f.send()).status,202)
  assert.equal(scoped,workspaceId)
  assert.equal((await fixture({resolveCollectorWorkspace:async()=>null}).send()).status,401)
})

test('rejected collector credentials are remembered and bounded per client network before the database',async()=>{
  let lookups=0
  const networkOf=(request:Request)=>request.headers.get('x-test-network')
  const f=fixture({resolveCollectorWorkspace:async()=>{lookups++;return null}},{clientNetworks:request=>{const value=networkOf(request);return value?[value]:null}})
  const guess=(network:string,token=newCollectorToken())=>f.app.request('http://localhost/api/collector/v1/events',{method:'POST',body:JSON.stringify({events:[event]}),headers:{authorization:`Bearer ${token}`,'content-type':'application/json','x-test-network':network}})
  const repeated=newCollectorToken()
  assert.equal((await guess('198.51.100.1',repeated)).status,401)
  assert.equal((await guess('198.51.100.1',repeated)).status,401)
  assert.equal(lookups,1,'a recently rejected credential does not reach the database again')
  for(let i=1;i<FAILED_TOKENS_PER_NETWORK;i++)assert.equal((await guess('198.51.100.1')).status,401)
  const before=lookups
  const blocked=await guess('198.51.100.1')
  assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'60')
  assert.equal(lookups,before,'a network over its budget never reaches the database')
  assert.equal((await guess('203.0.113.9')).status,401,'other networks are unaffected')
  assert.equal(lookups,before+1)
})

test('without a trusted client network no shared failure bucket can lock out collectors',async()=>{
  const f=fixture({resolveCollectorWorkspace:async()=>null})
  const guess=()=>f.app.request('http://localhost/api/collector/v1/events',{method:'POST',body:JSON.stringify({events:[event]}),headers:{authorization:`Bearer ${newCollectorToken()}`,'content-type':'application/json'}})
  for(let i=0;i<FAILED_TOKENS_PER_NETWORK+5;i++)assert.equal((await guess()).status,401)
})

test('NUL characters and nested attribute values are client errors, never a retryable 503',async()=>{
  const f=fixture()
  const post=(body:string)=>f.send('/events',{body})
  const batch=(overrides:Record<string,unknown>)=>JSON.stringify({events:[{...event,...overrides}]})
  assert.equal((await post(batch({event:'Synthetic\u0000login'}))).status,400)
  assert.equal((await post(batch({raw:'line one\u0000line two'}))).status,400)
  assert.equal((await post(batch({attributes:{'key\u0000':'value'}}))).status,400)
  assert.equal((await post(batch({attributes:{value:'a\u0000b'}}))).status,400)
  const depth=60_000
  const nested=`{"events":[${JSON.stringify(event).slice(0,-1)},"attributes":{"deep":${'['.repeat(depth)}${']'.repeat(depth)}}}]}`
  assert.equal((await post(nested)).status,400,'deep nesting is refused before serialisation')
  assert.equal(f.ingested(),0)
})

test('a blocked network still admits a collector credential that resolved recently',async()=>{
  const good=newCollectorToken();const goodHash=collectorTokenHash(good);let lookups=0
  const f=fixture({resolveCollectorWorkspace:async hash=>{lookups++;return hash===goodHash?'00000000-0000-4000-8000-000000000001':null}},{clientNetworks:()=>['198.51.100.0']})
  const send=(token:string)=>f.app.request('http://localhost/api/collector/v1/events',{method:'POST',body:JSON.stringify({events:[event]}),headers:{authorization:`Bearer ${token}`,'content-type':'application/json'}})
  assert.equal((await send(good)).status,202)
  for(let i=0;i<FAILED_TOKENS_PER_NETWORK;i++)assert.equal((await send(newCollectorToken())).status,401)
  const before=lookups
  assert.equal((await send(newCollectorToken())).status,429,'unknown credentials from the noisy network are refused')
  assert.equal(lookups,before,'and never reach the database')
  assert.equal((await send(good)).status,202,'the real collector sharing that address keeps working')
})

test('rotating IPv6 /64s inside one /48 does not escape the failed-credential budget',async()=>{
  let lookups=0
  const f=fixture({resolveCollectorWorkspace:async()=>{lookups++;return null}},{clientNetworks:request=>[request.headers.get('x-test-64')!,'2001:db8:1::/48']})
  const guess=(prefix:number)=>f.app.request('http://localhost/api/collector/v1/events',{method:'POST',body:JSON.stringify({events:[event]}),headers:{authorization:`Bearer ${newCollectorToken()}`,'content-type':'application/json','x-test-64':`2001:db8:1:${prefix.toString(16)}::/64`}})
  for(let i=0;i<FAILED_TOKENS_PER_WIDE_NETWORK;i++)assert.equal((await guess(i)).status,401)
  const before=lookups
  assert.equal((await guess(FAILED_TOKENS_PER_WIDE_NETWORK)).status,429,'a fresh /64 in the same /48 is refused')
  assert.equal(lookups,before)
})
