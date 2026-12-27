import assert from 'node:assert/strict'
import test from 'node:test'
import { COLLECTOR_BODY_READS, KEY_SHARE, WORKSPACE_BODY_READS, COLLECTOR_CONCURRENCY, WORKSPACE_CONCURRENCY, FAILED_TOKENS_PER_NETWORK, FAILED_TOKENS_PER_WIDE_NETWORK, createCollectorApi, type CollectorOptions, type CollectorStore } from '../server/collector-api.js'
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

test('the key names the app, and a refusal says what to change without repeating what was sent',async()=>{
  const stored:{source:string;host:string}[]=[]
  const f=fixture({ingestFromCollector:async(_hash,events)=>{stored.push(...events);return {accepted:1,duplicates:0,findings:0}}})
  const post=async(body:unknown)=>{const r=await f.send('/events',{body:JSON.stringify(body)});return [r.status,(await r.json() as {error?:{message:string}}).error?.message??''] as const}
  const {source:_source,host:_host,...bare}=event
  assert.equal((await post({events:[bare]}))[0],202);assert.deepEqual([stored[0].source,stored[0].host],['linux-auth','linux-auth'])
  assert.equal((await post({events:[event]}))[0],202);assert.equal(stored[1].host,'lab-01','what an app does send is kept')
  const [status,message]=await post({events:[bare,{...event,source:'SECRET-VALUE'}]})
  assert.equal(status,403);assert.match(message,/"linux-auth"/);assert.doesNotMatch(message,/SECRET-VALUE/)
  assert.equal(stored.length,2,'a wrong name stores nothing, not even the events before it')
  for(const [change,expected] of [[{severity:'SECRET-VALUE'},/^Event 2: severity must be low, medium or high$/],[{timestamp:'SECRET-VALUE'},/^Event 2: timestamp/],[{eventId:undefined},/^Event 2: eventId is required/],[{srcIp:'SECRET-VALUE'},/^Event 2: srcIp/],[{attributes:{a:{b:'SECRET-VALUE'}}},/^Event 2: attributes/],['SECRET-VALUE',/^Event 2 must be an object$/],[{'SECRET-VALUE':1},/^Event 2 has a field Veycord does not know/],[{source:5},/^Event 2: source/]] as const){
    const [code,text]=await post({events:[bare,typeof change==='string'?change:{...bare,...change}]})
    assert.equal(code,400);assert.match(text,expected);assert.doesNotMatch(text,/SECRET-VALUE/)
  }
  assert.match((await post([bare]))[1],/only one field, "events"/);assert.match((await post({events:[]}))[1],/between 1 and 100/)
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

test('apps that send at the same moment wait their turn, and no key or workspace can shut out the rest',async()=>{
  let running=0,most=0
  const workspaceOf=new Map<string,string>()
  const f=fixture({
    resolveCollectorWorkspace:async hash=>{await new Promise(r=>setTimeout(r,2));return workspaceOf.get(hash)??null},
    ingestFromCollector:async()=>{most=Math.max(most,++running);await new Promise(r=>setTimeout(r,10));running--;return {accepted:1,duplicates:0,findings:0}},
  })
  const key=(workspace:number)=>{const token=newCollectorToken();workspaceOf.set(collectorTokenHash(token),`00000000-0000-4000-8000-00000000000${workspace}`);return token}
  const as=(token:string,init:RequestInit={})=>Promise.resolve(f.send('/events',{...init,headers:{authorization:`Bearer ${token}`}}))
  const apps=[key(1),key(1),key(1)]
  const together=await Promise.all(apps.flatMap(app=>[as(app),as(app),as(app)]))
  assert.deepEqual(together.map(r=>r.status),Array(9).fill(202))
  assert.equal(most,WORKSPACE_CONCURRENCY,'one workspace still uses one place at a time')
  const flood=Promise.all(Array.from({length:40},()=>as(apps[0])))
  assert.equal((await as(apps[1])).status,202,'a flood from one app does not refuse the others beside it')
  assert.ok((await flood).filter(r=>r.status===503).length>=40-KEY_SHARE*2,'the line is bounded')
  const many=Array.from({length:12},()=>key(2)),other=key(3)
  for(const token of many)assert.equal((await as(token)).status,202)
  const greedy=Promise.all(many.flatMap(token=>Array.from({length:12},()=>as(token))))
  for(let i=0;i<5;i++)assert.equal((await as(other)).status,202,'a workspace with many keys does not refuse another workspace')
  await greedy
  const never=()=>as(apps[0],{body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"events":['))}}),duplex:'half'} as RequestInit)
  const reading=()=>stalled.filter(r=>r.status===408).length
  const slow=[never(),never(),never(),never()]
  await new Promise(r=>setTimeout(r,30))
  assert.equal((await as(apps[1])).status,202,'a key that never finishes sending does not hold up the others')
  let stalled=await Promise.all(slow)
  assert.equal(reading(),2,'one key holds two places at most')
  const third=key(1);assert.equal((await as(third)).status,202)
  stalled=await Promise.all([...apps,third].flatMap(app=>[1,2].map(()=>as(app,{body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{'))}}),duplex:'half'} as RequestInit))))
  assert.equal(reading(),WORKSPACE_BODY_READS,'and one workspace three')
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

test('a stalled collector body is cut off after three seconds and holds up nobody',async()=>{
  const f=fixture()
  const stalled=()=>f.send('/events',{body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"events":['))}}),duplex:'half'} as RequestInit)
  const started=Date.now()
  const first=stalled()
  await new Promise(r=>setImmediate(r))
  assert.equal((await f.send()).status,202,'the workspace keeps receiving meanwhile')
  assert.equal((await first).status,408)
  assert.ok(Date.now()-started<4_500)
  assert.equal((await f.send()).status,202)
})

test('slow bodies never hold database slots, so other workspaces keep ingesting until the body-read cap',async()=>{
  const workspaceOf=new Map<string,string>()
  const f=fixture({resolveCollectorWorkspace:async hash=>workspaceOf.get(hash)??null})
  let workspaces=0
  const newWorkspace=()=>{const token=newCollectorToken();workspaceOf.set(collectorTokenHash(token),`00000000-0000-4000-8000-${String(++workspaces).padStart(12,'0')}`);return token}
  const normal=()=>f.send('/events',{headers:{authorization:`Bearer ${newWorkspace()}`}})
  const stalled=()=>f.send('/events',{headers:{authorization:`Bearer ${newWorkspace()}`},body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"events":['))}}),duplex:'half'} as RequestInit)
  const slow:(Response|Promise<Response>)[]=[]
  // One at a time: each sender briefly needs a database slot for its lookup and allowance before it reaches the body.
  const stallUntil=async(count:number)=>{while(slow.length<count){slow.push(stalled());await new Promise(r=>setImmediate(r))}}
  await stallUntil(COLLECTOR_CONCURRENCY+2)
  assert.equal((await normal()).status,202,'more slow tenants than database slots do not starve a different workspace')
  await stallUntil(COLLECTOR_BODY_READS)
  const full=await normal()
  assert.equal(full.status,503,'the body-read cap bounds buffered bodies per gateway');assert.equal(full.headers.get('retry-after'),'1')
  assert.ok((await Promise.all(slow)).every(r=>r.status===408))
  assert.equal((await normal()).status,202,'every body-read slot is released after a 408')
})

test('no receiver slot leaks when a request fails at any stage',async()=>{
  type Stage=''|'resolve'|'authorize'|'ingest'
  let fail=''as Stage
  let charged=0
  const f=fixture({
    resolveCollectorWorkspace:async()=>{if(fail==='resolve')throw new Error('synthetic');return '00000000-0000-4000-8000-000000000001'},
    authorizeCollector:async()=>{charged++;if(fail==='authorize')throw new Error('synthetic');return {allowed:true,source:'linux-auth',id:'synthetic-id'}},
    ingestFromCollector:async()=>{if(fail==='ingest')throw new Error('synthetic');return {accepted:1,duplicates:0,findings:0}},
  })
  const aborted=()=>f.send('/events',{body:new ReadableStream({start(controller){controller.error(new Error('client went away'))}}),duplex:'half'} as RequestInit)
  const cases:[Stage,()=>Response|Promise<Response>,number][]=[
    ['resolve',()=>f.send(),503],['authorize',()=>f.send(),503],['ingest',()=>f.send(),503],
    ['',()=>f.send('/events',{body:'not json'}),400],['',()=>f.send('/events',{body:'x'.repeat(262145)}),413],['',aborted,503],
  ]
  for(const [mode,request,status] of cases){
    fail=mode
    for(let i=0;i<=Math.max(COLLECTOR_CONCURRENCY,COLLECTOR_BODY_READS);i++)assert.equal((await request()).status,status,`${mode||'body'} failure ${i}`)
  }
  fail=''
  charged=0
  assert.equal((await f.send('/events',{body:'not json'})).status,400)
  assert.equal(charged,1,'a malformed body is still charged to the per-credential allowance')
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
