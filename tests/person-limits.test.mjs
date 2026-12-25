// #1962 #1860 #1861 #1878: what the app does at each limit, and what it says or records.
import test from 'node:test';import assert from 'node:assert/strict';
import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import * as dates from '../src/lib/search/dates.ts';import * as operators from '../src/lib/search/operators.ts';
import {abortSignals} from '../src/lib/cancellation.ts';import {SEARCH_SERVER_TIMEOUT_MS} from '../src/lib/search/deadline.ts';
import {capUser} from '../src/lib/limits/user-cap.ts';import {traceText} from '../src/lib/trace/record.ts';
import {machineMessage} from '../src/i18n/machine-messages.ts';import {createToken} from '../src/lib/agents/tokens.ts';
const NextResponse={json:(body,init)=>Response.json(body,init)};
function load(file,modules,globals={}){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];},Date,JSON,URL,Response,Error,console,Promise,...globals});return exports;}
/** The hourly counter, as the database keeps it. */
function counter(limit){const calls=[];return{calls,capUser:(id,route,_db,options)=>capUser(id,route,{rpc:async(_name,args)=>{calls.push(args.p_route);return{data:calls.filter(r=>r===args.p_route).length<=limit,error:null};}},options)};}
function search(limit,rows){
 let models=0;const hits=counter(limit),client={auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}}})},rpc:async()=>({data:rows(),error:null})};
 const outputText=JSON.stringify({terms:['x'],date_from:null,date_to:null,meal:null,big:true,rank:'largest',latest_only:false});
 const query=load('src/lib/search/query.ts',{'server-only':{},'./dates':dates,'./operators':operators,'@/lib/meta/client':{createResponse:async()=>{models++;return{status:'completed',outputText};}},'@/lib/prompts/spark/search-query':{searchQueryPrompt:'',searchQuerySchema:{}},'@/lib/posts/feed':{getPostCards:async(_db,ids)=>ids.map(id=>({id}))}});
 const route=load('src/app/api/search/route.ts',{'next/server':{NextResponse},'@/lib/supabase/server':{createClient:async()=>client},'@/lib/search/query':query,'@/lib/limits/user-cap':hits,'@/lib/cancellation':{abortSignals},'@/lib/search/deadline':{SEARCH_SERVER_TIMEOUT_MS}});
 return{get:q=>route.GET(new Request('http://local/api/search?tz=UTC&q='+encodeURIComponent(q))),hits,models:()=>models};
}
test('the 121st AI search makes no AI request, says so, and searching by name still works',async()=>{
 let rows=[];const s=search(120,()=>rows);
 for(let i=0;i<120;i++)assert.equal((await s.get('my biggest dinner')).status,200);
 assert.equal(s.models(),120);
 const refused=await s.get('my biggest dinner');
 assert.equal(refused.status,429);assert.equal((await refused.json()).message_code,'searchLimitReached');assert.ok(Number(refused.headers.get('Retry-After'))>0);
 assert.equal(s.models(),120);
 rows=[{id:'meal'}];const named=await s.get('rice');
 assert.equal(named.status,200);assert.equal((await named.json()).posts.length,1);assert.equal(s.models(),120);
});
test('a search that finds meals by name never counts',async()=>{const s=search(0,()=>[{id:'meal'}]);for(let i=0;i<5;i++)assert.equal((await s.get('rice')).status,200);assert.deepEqual(s.hits.calls,[]);});

test('a refused label photo gets no upload address and leaves nothing to clean up',async()=>{
 const work=[];const make=limit=>load('src/app/api/media/sign-upload/route.ts',{'next/server':{NextResponse},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}}})}})},'@/lib/supabase/admin':{createAdminClient:()=>({})},'@/lib/media/staged-photo':{queueStagedPhotoCleanup:async()=>work.push('cleanup')},'@/lib/media/storage':{signShotUploads:async()=>{work.push('sign');return[];}},'@/lib/limits/user-cap':counter(limit)},{crypto});
 const ask=route=>route.POST(new Request('http://local/x',{method:'POST',body:'{"staged":true}'}));
 assert.equal((await ask(make(0))).status,429);assert.deepEqual(work,[]);
 assert.equal((await ask(make(1))).status,200);assert.deepEqual(work,['cleanup','sign']);
});
test('undoing a correction uses the corrections allowance and changes nothing when refused',async()=>{
 const rpc=[];const client={auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}}})},from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{id:'c'},error:null})}),rpc:async name=>{rpc.push(name);return{data:true,error:null};}};
 for(const [limit,status,calls]of[[0,429,[]],[1,204,['revert_correction']]]){const hits=counter(limit);rpc.length=0;
  const route=load('src/app/api/posts/[id]/comments/[commentId]/revert/route.ts',{'@/lib/cancellation':{abortSignals},'next/server':{NextResponse,after(){}},'@/lib/supabase/server':{createClient:async()=>client},'@/lib/posts/items':{isUuid:()=>true},'@/lib/limits/user-cap':hits});
  assert.equal((await route.POST(new Request('http://local/x',{method:'POST'}),{params:Promise.resolve({id:'p',commentId:'c'})})).status,status);
  assert.deepEqual(rpc,calls);assert.deepEqual(hits.calls,['correct']);}
});
test('a full connection list has its own message, and the hourly limit creates nothing',async()=>{
 const full={from:()=>({insert:()=>({select:()=>({single:async()=>({data:null,error:{code:'P4290'}})})})})};
 await assert.rejects(createToken('owner','Agent',full),error=>error.message_code==='agentConnectionLimit'&&error.status===429);
 let made=0;const actions=load('src/app/profile/agents/actions.ts',{'next/cache':{revalidatePath(){}},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}},error:null})}})},'@/lib/agents/tokens':{AgentError:class extends Error{},createToken:async()=>{made++;return{id:'t'};}},'@/lib/posts/items':{isUuid:()=>true},'@/lib/limits/user-cap':counter(1)});
 assert.equal((await actions.createTokenAction('Agent')).id,'t');assert.equal((await actions.createTokenAction('Agent')).message_code,'route_e4b3b1ea79cb');assert.equal(made,1);
});
for(const [name,extra]of[['tick',{'@/lib/queue/tick':{queueTick:async()=>{throw Error('relation "private_table" is broken');}},'@/lib/queue/lease':{LEASE_TTL_SECONDS:1},'@/lib/meal-groups/notify':{},'@/lib/fdc/outage':{maintainFdcOutage:async()=>{}},'node:crypto':{randomUUID:()=>'h'}}],['drain',{'@/lib/queue/lease':{holdsActiveLease:async()=>true},'@/lib/worker/drain':{runWorker:async()=>{throw Error('relation "private_table" is broken');}}}]])
 test(`/api/jobs/${name} answers a failure with a fixed sentence and logs the real one`,async()=>{
  const logged=[];const route=load(`src/app/api/jobs/${name}/route.ts`,{'@/lib/cancellation':{abortSignals},'@/i18n/machine-messages':{machineMessage},'next/server':{NextResponse,after(){}},'@/lib/supabase/admin':{createAdminClient:()=>({})},...extra},{console:{info(){},error:(...a)=>logged.push(a.join(' '))}});
  const response=await route.GET(new Request('http://local/x?holder=h'));assert.equal(response.status,500);
  assert.doesNotMatch(await response.text(),/private_table/);assert.match(logged.join('\n'),/private_table/);
 });
test('credentials under longer names are left out of the record, and ordinary text is not',()=>{
 for(const text of ['OPENAI_API_KEY=hidden-1','my_secret: hidden-1','API_KEY_PROD=hidden-1','{"client_secret_v2": "hidden-1", x','{"dbPassword":"hidden-1", x','password=hidden-1','aws_secret_access_key = hidden-1'])assert.doesNotMatch(traceText(text),/hidden-1/,text);
 for(const text of ['the secret sauce was good: spicy','rice: 200 g, chicken: 150 g','keyboard: none'])assert.equal(JSON.parse(traceText(text)),text);
 const started=Date.now();traceText('secret'+'_a'.repeat(100000));assert.ok(Date.now()-started<2000);
});
