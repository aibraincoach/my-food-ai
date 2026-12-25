import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as tokens from '../src/lib/agents/tokens.ts';
import {OWNER_TOOLS,OWNER_LIMITS} from '../src/lib/agents/owner-tools.ts';
import {OWNER_TABLES,REFUSED_TABLES,isSecretColumn,resolveReadTable,tableListing} from '../src/lib/agents/owner-tables.ts';
import {callOwnerTool} from '../src/lib/agents/owner-ops.ts';
import {ownerMcpPost} from '../src/lib/agents/owner-mcp.ts';
process.env.NEXT_PUBLIC_SUPABASE_URL??='http://127.0.0.1:54321';
process.env.SUPABASE_SECRET_KEY??='test-secret-key';
const ownerToken=()=>tokens.randomToken('read_only','owner');
const identity={userId:'owner-id',tokenId:'token-id',mode:'read_only'};
const uuid='11111111-1111-4111-8111-111111111111';
const now='2026-12-17T12:00:00.000Z';
function request(token){return new Request('https://local/mcp/owner',{headers:token?{Authorization:'Bearer '+token}:{}});}
function ownerAuthDb({row,role='owner',roleError=null,profilePresent=true,limit=60}={}){
 let hits=0;const lookups=[];
 return {
  from(table){
   lookups.push(table);
   const chain={select(){return chain;},eq(){return chain;},maybeSingle:async()=>{
    if(table==='agent_tokens')return{data:row,error:null};
    if(table==='profiles')return{data:profilePresent?{role}:null,error:roleError};
    throw Error('Unexpected table '+table);
   }};
   return chain;
  },
  rpc:async(name,args)=>{assert.equal(name,'agent_hit');hits+=args.p_increment;return{data:hits<=limit,error:null};},
  stats:()=>({hits,lookups})
 };
}
const ownerRow={id:'token-id',user_id:'owner-id',revoked_at:null,mode:'read_only',access_kind:'owner',expires_at:new Date(Date.now()+86_400_000).toISOString()};
function mockDb(handlers={}){
 const calls=[];
 return {calls,rpc:async(name,args)=>{
  calls.push({name,args});
  if(handlers[name])return handlers[name](args);
  return {data:{ok:true},error:null};
 }};
}
test('owner tools/list has the read tools and no writing tool',async()=>{
 const response=await ownerMcpPost(new Request('https://local/mcp/owner',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),async()=>identity);
 assert.equal(response.status,200);
 const body=await response.json();
 const names=body.result.tools.map(tool=>tool.name).sort();
 assert.deepEqual(names,['get_feed','get_meal','get_person','get_photo','list_errors','list_jobs','list_meals','list_people','list_reports','list_tables','overview','read_audit','read_table']);
 assert.deepEqual(names,OWNER_TOOLS.map(tool=>tool.name).sort());
 for(const name of names){
  assert.match(name,/^(overview|list_|get_|read_)/);
  assert.doesNotMatch(name,/log_meal|correct_meal|write|create|update|delete|remove|post_meal/i);
 }
 for(const tool of OWNER_TOOLS)assert.equal(tool.inputSchema.additionalProperties,false);
 const db=mockDb();
 assert.deepEqual(await callOwnerTool(identity,'log_meal',{caption:'No'},db),{ok:false,code:'route_31ddb0abd2ff',status:400});
 assert.deepEqual(await callOwnerTool(identity,'correct_meal',{id:uuid,text:'No'},db),{ok:false,code:'route_31ddb0abd2ff',status:400});
 assert.deepEqual(db.calls,[]);
});
test('owner authentication refuses missing, person, read-write, revoked, role-removed and profile-error credentials',async()=>{
 const token=ownerToken();
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(),1,ownerAuthDb({row:ownerRow})),e=>e.status===401);
 for(const credential of[tokens.randomToken('read_only'),tokens.randomToken('read_write')]){
  await assert.rejects(()=>tokens.authenticateOwnerBearer(request(credential),1,ownerAuthDb({row:ownerRow})),e=>e.status===401);
  await assert.rejects(()=>tokens.authenticateBearer(request(credential.replace(/^mfa_live_/,'mfa_own_')),1,ownerAuthDb({row:ownerRow})),e=>e.status===401);
 }
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:{...ownerRow,revoked_at:now}})),e=>e.status===401);
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:{...ownerRow,access_kind:'token',expires_at:null}})),e=>e.status===401);
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:ownerRow,role:'user'})),e=>e.status===401);
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:ownerRow,role:'admin'})),e=>e.status===401);
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:ownerRow,profilePresent:false})),e=>e.status===401);
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:ownerRow,roleError:Error('down')})),e=>e.status===503);
 assert.deepEqual(await tokens.authenticateOwnerBearer(request(token),1,ownerAuthDb({row:ownerRow,role:'owner'})),{userId:'owner-id',tokenId:'token-id',mode:'read_only'});
 // An owner token never works on the person's /mcp bearer path, and a person's key never works on the owner path.
 const before=ownerAuthDb({row:ownerRow});
 await assert.rejects(()=>tokens.authenticateBearer(request(token),1,before),e=>e.status===401);
 assert.deepEqual(before.stats().lookups,[]);
 await assert.rejects(()=>tokens.authenticateAddressKey(token,1,before),e=>e.status===401);
 assert.deepEqual(before.stats().lookups,[]);
});
test('owner MCP route refuses a person token and missing auth without reading',async()=>{
 const ownerRoute=await import('../src/app/mcp/owner/route.ts');
 const mcpRoute=await import('../src/app/mcp/route.ts');
 const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'});
 const person=tokens.randomToken('read_only'),live=tokens.randomToken('read_write');
 const requestPost=(url,headers={})=>new Request(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body});
 assert.equal((await ownerRoute.POST(requestPost('https://local/mcp/owner'))).status,401);
 assert.equal((await ownerRoute.POST(requestPost('https://local/mcp/owner',{Authorization:'Bearer '+person}))).status,401);
 assert.equal((await ownerRoute.POST(requestPost('https://local/mcp/owner',{Authorization:'Bearer '+live}))).status,401);
 const owner=ownerToken();
 assert.equal((await mcpRoute.POST(requestPost('https://local/mcp',{Authorization:'Bearer '+owner}))).status,401);
});
test('#1898 an owner key works for 30 days and then answers 401; one without an end date never works',async()=>{
 const token=ownerToken(),at=days=>ownerAuthDb({row:{...ownerRow,expires_at:new Date(Date.now()+days*86_400_000).toISOString()}});
 assert.equal((await tokens.authenticateOwnerBearer(request(token),1,at(1))).tokenId,'token-id');
 const ended=at(-1);await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,ended),e=>e.status===401);assert.equal(ended.stats().hits,0);
 for(const expires_at of[null,'not a date']){const db=ownerAuthDb({row:{...ownerRow,expires_at}});await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,db),e=>e.status===503);assert.equal(db.stats().hits,0);}
 const made=expires_at=>({from:()=>{const chain={insert:()=>chain,select:()=>chain,single:async()=>({data:{id:uuid,name:'Agent',expires_at},error:null})};return chain;}});
 await assert.rejects(()=>tokens.createToken('owner-id','Agent',made(null),'read_only','owner'),e=>e.status===503);
 assert.equal((await tokens.createToken('owner-id','Agent',made(now),'read_only','owner')).expires_at,now);
});
test('#1958 no address holds an owner key, and no refusal repeats it',async()=>{
 assert.equal(fs.existsSync('src/app/mcp/owner/k'),false);
 for(const file of fs.readdirSync('src',{recursive:true}))if(/\.tsx?$/.test(file))assert.doesNotMatch(fs.readFileSync('src/'+file,'utf8'),/mcp\/owner\/k|ownerConnectionAddress/,file);
 const token=ownerToken();
 // A person's address route refuses the owner's key without looking it up.
 const route=await import('../src/app/mcp/k/[key]/route.ts');
 const refused=await route.POST(new Request('https://local/mcp/k/'+token,{method:'POST',body:'{}'}),{params:Promise.resolve({key:token})});
 assert.equal(refused.status,401);assert.equal((await refused.text()).includes(token),false);assert.equal([...refused.headers.values()].join(' ').includes(token),false);
 for(const text of['GET /mcp/owner/k/'+token+' failed','Authorization: Bearer '+token])assert.equal(tokens.redactAgentSecrets(text).includes(token),false);
});
test('the 61st owner call in a minute is refused with 429',async()=>{
 const token=ownerToken(),db=ownerAuthDb({row:ownerRow,role:'owner'});
 for(let i=0;i<60;i++)assert.equal((await tokens.authenticateOwnerBearer(request(token),1,db)).tokenId,'token-id');
 await assert.rejects(()=>tokens.authenticateOwnerBearer(request(token),1,db),e=>e.status===429&&e.message_code==='route_802600d12446');
 assert.equal(db.stats().hits,61);
});
test('read_table allowlist hides every secret-named column and refuses unlisted or refused tables',()=>{
 const byTable=new Map(OWNER_TABLES.map(entry=>[entry.table,entry]));
 assert.deepEqual([...byTable.keys()].filter(name=>REFUSED_TABLES.includes(name)),[]);
 for(const secret of[
  ['agent_tokens','token_hash'],['post_media','photo_secret'],['profiles','avatar_secret'],['share_tokens','hash'],
  ['share_tokens','link_sha256'],['meal_share_links','secret_sha256'],['meal_share_links','encrypted_secret'],
  ['share_attributions','token_hash'],['media_r2_copy','sha256'],
  ['post_photo_screens','source_sha256'],['jp_foods','record_sha256'],['food_post_operations','request_key'],
 ]){
  const spec=byTable.get(secret[0]);assert.ok(spec,secret[0]);
  assert.equal(spec.columns.includes(secret[1]),false,secret[0]+'.'+secret[1]);
  assert.equal(isSecretColumn(secret[1]),true,secret[1]);
 }
 for(const spec of OWNER_TABLES)for(const column of spec.columns)assert.equal(isSecretColumn(column),false,spec.table+'.'+column);
 const tokensTable=resolveReadTable('agent_tokens',undefined,undefined);
 assert.equal(tokensTable.columns.includes('token_hash'),false);
 assert.equal(tokensTable.columns.includes('token_last4'),true);
 assert.throws(()=>resolveReadTable('agent_tokens',['id','token_hash'],{}),e=>e.status===403&&e.message_code==='ownerMcpTableRefused');
 assert.throws(()=>resolveReadTable('posts',undefined,{token_hash:'x'}),e=>e.status===403);
 assert.throws(()=>resolveReadTable('worker_lease',undefined,undefined),e=>e.status===403);
 assert.throws(()=>resolveReadTable('meds_vitamins',undefined,undefined),e=>e.status===403);
 assert.throws(()=>resolveReadTable('post_items',['id','box'],{}),e=>e.status===403);
 assert.throws(()=>resolveReadTable('post_items',['id','mask_path'],{}),e=>e.status===403);
 assert.throws(()=>resolveReadTable('not_a_table',undefined,undefined),e=>e.status===403);
 assert.equal(JSON.stringify(tableListing()).includes('token_hash'),false);
});
test('read_table and list_tables call their audited RPCs with allowlisted columns only',async()=>{
 const db=mockDb({
  owner_mcp_read_table:()=>({data:{table:'agent_tokens',columns:['id','name'],rows:[{id:'t1',name:'Agent'}],has_more:false},error:null}),
  owner_mcp_audit:()=>({data:null,error:null}),
 });
 const read=await callOwnerTool(identity,'read_table',{table:'agent_tokens',columns:['id','name'],filters:{id:'t1'},page:2,limit:100},db);
 assert.equal(db.calls[0].name,'owner_mcp_read_table');
 assert.equal(db.calls[0].args.p_tool,'read_table');
 assert.equal(db.calls[0].args.p_actor,'owner-id');
 assert.equal(db.calls[0].args.p_token,'token-id');
 assert.deepEqual(db.calls[0].args.p_columns,['id','name']);
 assert.deepEqual(db.calls[0].args.p_filters,{id:'t1'});
 assert.equal(db.calls[0].args.p_limit,100);
 assert.equal(read.ok,true);assert.equal(read.kind,'data');assert.equal(read.value.rows[0].name,'Agent');
 assert.deepEqual(await callOwnerTool(identity,'read_table',{table:'agent_tokens',columns:['token_hash']},db),{ok:false,code:'ownerMcpTableRefused',status:403});
 assert.deepEqual(await callOwnerTool(identity,'read_table',{table:'worker_lease'},db),{ok:false,code:'ownerMcpTableRefused',status:403});
 const tables=await callOwnerTool(identity,'list_tables',{},db);
 assert.equal(db.calls.at(-1).name,'owner_mcp_audit');
 assert.equal(db.calls.at(-1).args.p_tool,'list_tables');
 assert.equal(db.calls.at(-1).args.p_surface,'tables');
 assert.equal(tables.ok,true);const listing=tables.value;
 assert.ok(listing.tables.some(table=>table.table==='agent_tokens'));
 assert.equal(JSON.stringify(listing).includes('token_hash'),false);
});
test('page size cap and overview range are enforced before any read',async()=>{
 const db=mockDb();
 for(const [tool,args] of[
  ['list_meals',{limit:101}],['list_jobs',{limit:101}],['read_table',{table:'profiles',limit:101}],['get_person',{id:uuid,limit:51}],
  ['list_people',{page:100001}],['get_feed',{person_id:uuid,limit:51}],['read_audit',{limit:101}],['list_reports',{limit:101}],
 ])assert.deepEqual(await callOwnerTool(identity,tool,args,db),{ok:false,code:'ownerMcpInvalidArgs',status:400},`${tool} ${JSON.stringify(args)}`);
 assert.deepEqual(await callOwnerTool(identity,'overview',{from:'2026-09-01T00:00:00Z',until:'2026-12-17T00:00:00Z'},db),{ok:false,code:'route_9588923e9714',status:400});
 for(const tool of OWNER_TOOLS){
  const limit=tool.inputSchema.properties.limit;
  if(limit)assert.ok(limit.maximum<=OWNER_LIMITS.pageSizeMaximum,tool.name);
 }
 assert.equal(OWNER_LIMITS.pageSizeMaximum,100);
 assert.deepEqual(db.calls,[]);
});
test('every owner read tool sends one RPC naming the token and tool',async()=>{
 const db=mockDb({
  owner_mcp_get_person:()=>({data:{person:{id:uuid},posts:[],nextCursor:null},error:null}),
  owner_mcp_get_feed:()=>({data:{person:{id:uuid},posts:[],nextCursor:null},error:null}),
  owner_mcp_list_reports:()=>({data:[],error:null}),
  owner_mcp_read_audit:()=>({data:{entries:[]},error:null}),
  owner_mcp_audit:()=>({data:null,error:null}),
 });
 const calls=[
  ['overview',{from:'2026-12-10T00:00:00Z',until:'2026-12-17T00:00:00Z'}],
  ['list_people',{filter:'everyone'}],['get_person',{id:uuid}],['list_meals',{person_id:uuid}],['get_meal',{id:uuid}],
  ['get_feed',{person_id:uuid}],['list_errors',{}],['list_jobs',{}],['list_reports',{}],['read_audit',{}],['list_tables',{}],
  ['read_table',{table:'profiles',columns:['id']}],
 ];
 for(const [tool,args] of calls){
  const before=db.calls.length;
  const result=await callOwnerTool(identity,tool,args,db);
  assert.equal(result.ok,true,tool);
  assert.equal(db.calls.length,before+1,tool);
  const call=db.calls.at(-1);
  assert.equal(call.args.p_actor,'owner-id',tool);
  assert.equal(call.args.p_token,'token-id',tool);
  assert.equal(call.args.p_tool,tool,tool);
 }
});
test('list_reports and get_feed fetch page 2 with the before cursors from page 1, and get_person has no cursor',async()=>{
 const p1='21111111-1111-4111-8111-111111111111',p2='22111111-1111-4111-8111-111111111111';
 const r1='31111111-1111-4111-8111-111111111111',r2='32111111-1111-4111-8111-111111111111';
 const db=mockDb({
  owner_mcp_get_feed:()=>({data:{person:{id:uuid},posts:[{id:p1,eaten_at:'2026-12-02T00:00:00Z'},{id:p2,eaten_at:'2026-12-01T00:00:00Z'}]},error:null}),
  owner_mcp_list_reports:()=>({data:[{id:r1,created_at:'2026-12-02T00:00:00Z'},{id:r2,created_at:'2026-12-01T00:00:00Z'}],error:null}),
  owner_mcp_get_person:()=>({data:{person:{id:uuid},posts:[{id:p1,eaten_at:'2026-12-02T00:00:00Z'},{id:p2,eaten_at:'2026-12-01T00:00:00Z'}]},error:null}),
 });
 const text=result=>{assert.equal(result.ok,true);assert.equal(result.kind,'data');return result.value;};
 const page1=text(await callOwnerTool(identity,'get_feed',{person_id:uuid,limit:1},db));
 assert.deepEqual(page1.posts.map(post=>post.id),[p1]);
 assert.deepEqual(page1.next,{before:'2026-12-02T00:00:00Z',before_id:p1});
 const page2=text(await callOwnerTool(identity,'get_feed',{person_id:uuid,limit:1,before:page1.next.before,before_id:page1.next.before_id},db));
 assert.deepEqual(db.calls.at(-1).args.p_before,'2026-12-02T00:00:00Z');
 assert.deepEqual(db.calls.at(-1).args.p_before_id,p1);
 assert.deepEqual(page2.next,{before:'2026-12-02T00:00:00Z',before_id:p1});
 const reports1=text(await callOwnerTool(identity,'list_reports',{limit:1},db));
 assert.deepEqual(reports1.next,{before:'2026-12-02T00:00:00Z',before_id:r1});
 const reports2=text(await callOwnerTool(identity,'list_reports',{limit:1,before:reports1.next.before,before_id:reports1.next.before_id},db));
 assert.deepEqual(db.calls.at(-1).args.p_before,'2026-12-02T00:00:00Z');
 assert.deepEqual(db.calls.at(-1).args.p_before_id,r1);
 assert.deepEqual(reports2.next,{before:'2026-12-02T00:00:00Z',before_id:r1});
 const person=text(await callOwnerTool(identity,'get_person',{id:uuid},db));
 assert.equal('next' in person,false);
 assert.equal('nextCursor' in person,false);
});
test('get_meal returns no outline or mask fields for a person agent and the owner reader has none',async()=>{
 const item={id:'item-1',name:'Rice',portion_text:'100 g',portion_grams:100,box:{left:0,top:0,right:1,bottom:1},mask_path:'u/p/masks/i.png',maskUrl:'https://signed/mask',calories:100,protein_g:1,carbs_g:0};
 const post={id:uuid,caption:'Rice',status:'queued',eaten_at:now,items:[item]};
 const activity=[];
 const db={
  from(table){
   if(table==='posts'){const chain={select(){return chain;},is(){return chain;},eq(){return chain;},maybeSingle:async()=>({data:{id:uuid},error:null})};return chain;}
   if(table==='post_comments'){const chain={select(){return chain;},eq(){return chain;},order:async()=>({data:[],error:null})};return chain;}
   if(table==='agent_activity')return{insert(value){activity.push(value);return{error:null};}};
   throw Error('Unexpected table '+table);
  },
  rpc:()=>assert.fail('No write rpc'),
 };
 const exported={};
 const mocks={
  '@/lib/posts/author-locale':{publishAuthoredPost:()=>assert.fail('No publish')},
  '@/lib/media/store/supabase-server':{serviceMediaStore:()=>({})},
  '@/lib/media/store/read-server':{withR2Reads:async store=>store},
  '@/lib/posts/capture-zone':{captureZone:()=>null},
  '@/lib/posts/comment-message':{commentText:()=>''},
  './contract':{AGENT_LIMITS:{caption:2000,correction:4000,listMinimum:1,listMaximum:50,listDefault:20,bodyBytes:65536,callsPerMinute:60},AGENT_SUCCESS:{list_meals:200,get_meal:200,log_meal:201,correct_meal:201},AGENT_ERROR_STATUS:{invalid:400,unauthorized:401,forbidden:403,notFound:404,tooLarge:413,rateLimited:429,internal:500,unavailable:503}},
  '@/i18n/nutrition':{nutritionTranslator:()=>()=>''},
  '@/lib/supabase/admin':{createAdminClient:()=>db},
  '@/lib/posts/feed':{getPostCards:async()=>[post],getPostCard:async()=>post},
  '@/lib/posts/items':{isUuid:v=>v===uuid,getPostDetail:async()=>({post,items:[item]})},
  '@/lib/posts/summary-line':{summaryLine:()=>''},
  '@/lib/nutrition/totals':{sumNutrition:()=>assert.fail('Queued fixture has no totals'),UNNAMED_ITEM:'item'},
  '@/lib/posts/eaten-at':{validEatenAt:()=>null},
  './tokens':tokens,
 };
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/ops.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,Date,Map,require:name=>{assert.ok(name in mocks,name);return mocks[name];}});
 const result=await exported.getMeal(identity,uuid,db);
 assert.equal(result.items.length,1);
 for(const field of['box','mask_path','maskUrl'])assert.equal(Object.hasOwn(result.items[0],field),false,field);
 assert.equal(result.items[0].name,'Rice');
 assert.equal(activity.length,1);
 // Owner get_meal delegates to the admin console meal reader (no outline columns).
 const sql=fs.readFileSync('supabase/migrations/0175_owner_mcp_tools.sql','utf8');
 const body=sql.slice(sql.indexOf('create function public.owner_mcp_get_meal'),sql.indexOf('revoke all on function public.owner_mcp_get_meal'));
 assert.match(body,/public\.admin_read_content\(p_actor,'meal'/);
 assert.doesNotMatch(body,/mask_path|maskUrl|\bbox\b/);
 const ownerDb=mockDb({owner_mcp_get_meal:()=>({data:{id:uuid,items:[{id:'item-1',name:'Rice'}]},error:null})});
 const ownerResult=await callOwnerTool(identity,'get_meal',{id:uuid},ownerDb);
 assert.equal(ownerDb.calls[0].args.p_tool,'get_meal');
 assert.equal(ownerResult.ok,true);assert.equal(ownerResult.kind,'data');assert.doesNotMatch(JSON.stringify(ownerResult.value),/mask_path|maskUrl|"box"/);
});

test('the public agent reference does not list outlines among get_meal output',()=>{
 const reference=fs.readFileSync('src/lib/agents/reference.ts','utf8');
 const guide=fs.readFileSync('docs/agents.md','utf8');
 assert.doesNotMatch(reference,/outline|mask/i);
 assert.doesNotMatch(guide,/outline|mask_path|maskUrl/i);
});

function loadPhotoOwnerOps(inspect){
 const storeCalls=[];
 const mocks={
  '@/lib/supabase/admin':{createAdminClient:()=>assert.fail('No admin client')},
  '@/lib/posts/feed-cursor':{validTimestamp:()=>null},
  '@/lib/media/store/supabase-server':{serviceMediaStore:(...args)=>{storeCalls.push(args);return store;}},
  '@/lib/media/store/read-server':{withR2Reads:async store=>store},
  '@/lib/media/photo-limits':{MAX_ORIGINAL_PHOTO_BYTES:1},
  '@/lib/media/store/types':{mediaReadFailureStatus:error=>error.kind==='missing'||error.kind==='denied'?404:503},
  '@/lib/admin/photo-inspection':{inspectOriginalPhoto:inspect},
  './tokens':tokens,
  './owner-tables':{resolveReadTable:()=>assert.fail('No table'),tableListing:()=>[]},
  './owner-tools':{OWNER_LIMITS:{pageMaximum:100,pageSizeMaximum:50}},
 };
 let store={get:async()=>assert.fail('No store get')};
 const exported={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/owner-ops.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,Date,Map,process,setTimeout,clearTimeout,AbortController,URL,require:name=>{assert.ok(name in mocks,name);return mocks[name];}});
 const db={rpc:async(name)=>{assert.equal(name,'owner_mcp_read_photo');return{data:{storage_path:'owner/post/media.jpg'},error:null};}};
 return{call:exported.callOwnerTool,db,storeCalls,setStore(next){store=next;}};
}
test('a refused photo inspection never touches the media store',async()=>{
 const ops=loadPhotoOwnerOps(async()=>{throw Error('Photo unavailable');});
 assert.deepEqual({...await ops.call(identity,'get_photo',{post_id:uuid,media_id:uuid},ops.db)},{ok:false,code:'ownerMcpNotFound',status:404});
 assert.deepEqual(ops.storeCalls,[],'refused inspection downloads nothing');
});
for(const[title,get,status,code]of[
 ['a missing photo reads as 404',async()=>({data:null,error:{kind:'missing'}}),404,'ownerMcpNotFound'],
 ['a denied photo reads as 404',async()=>({data:null,error:{kind:'denied'}}),404,'ownerMcpNotFound'],
 ['a failed store read gives 503',async()=>({data:null,error:{kind:'failed'}}),503,'ownerMcpPhotoUnavailable'],
 ['a thrown store error (as on abort) gives 503',async()=>{throw Error('aborted');},503,'ownerMcpPhotoUnavailable'],
])test(title,async()=>{
 const ops=loadPhotoOwnerOps(async(db,actor,post,media,path,read)=>read());
 ops.setStore({get:get});
 assert.deepEqual({...await ops.call(identity,'get_photo',{post_id:uuid,media_id:uuid},ops.db)},{ok:false,code,status});
});

test('list_meals refuses an empty range and documents the until rule',async()=>{
 const db=mockDb({owner_mcp_list_meals:()=>({data:[],error:null})});
 assert.deepEqual(await callOwnerTool(identity,'list_meals',{person_id:uuid,from:'2026-12-19',until:'2026-12-19'},db),{ok:false,code:'route_9588923e9714',status:400});
 assert.deepEqual(db.calls,[],'equal dates never reach the database');
 const listed=await callOwnerTool(identity,'list_meals',{person_id:uuid,from:'2026-12-19',until:'2026-12-20'},db);
 assert.equal(listed.ok,true);
 assert.equal(db.calls.length,1);
 assert.equal(db.calls[0].args.p_from,'2026-12-19T00:00:00.000Z');
 assert.equal(db.calls[0].args.p_until,'2026-12-20T00:00:00.000Z');
 for(const name of['list_meals','overview']){
  const tool=OWNER_TOOLS.find(tool=>tool.name===name);
  assert.match(tool.description,/"until" is not included/);
  assert.match(tool.description,/for one whole day, send the next day as "until"/);
 }
});
