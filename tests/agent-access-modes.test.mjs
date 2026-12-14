import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import * as tokens from '../src/lib/agents/tokens.ts';import {logMeal,correctMeal}from'../src/lib/agents/ops.ts';
const key='mfa_read_'+ 'A'.repeat(32),id='11870000-0000-4000-8000-000000000001';
function db(mode,revoked=false,credential=mode==='read_write'?key.replace('mfa_read_','mfa_live_'):key){let hits=0,lookups=0;return{from(table){assert.equal(table,'agent_tokens');lookups++;return{select(){return this},eq(column,hash){assert.equal(column,'token_hash');assert.equal(hash,tokens.hashToken(credential));assert.equal(hash.includes(key),false);return this},maybeSingle:async()=>({data:{id:'token-id',user_id:'owner',mode,access_kind:'token',expires_at:null,revoked_at:revoked?'2026-01-01':null},error:null})}},rpc:async(name,args)=>{assert.equal(name,'agent_hit');hits+=args.p_increment;return{data:hits<=60,error:null}},stats:()=>({hits,lookups})};}
const request=(credential=key)=>new Request('http://local/api/agent/meals',{headers:{Authorization:'Bearer '+credential}});
for(const mode of ['read_only','read_write'])for(const transport of ['bearer','address'])for(const operation of ['list_meals','get_meal','log_meal','correct_meal'])test(`${mode} ${transport} ${operation}: shared authentication and permission boundary`,async()=>{
 const store=db(mode),credential=mode==='read_write'?key.replace('mfa_read_','mfa_live_'):key,authenticate=()=>transport==='address'?tokens.authenticateAddressKey(credential,1,store):tokens.authenticateBearer(request(credential),1,store);
 if(mode==='read_write'&&transport==='address'){await assert.rejects(authenticate,e=>e.status===403);assert.equal(store.stats().hits,0);return;}
 const identity=await authenticate();assert.deepEqual(identity,{userId:'owner',tokenId:'token-id',mode});assert.equal(JSON.stringify(identity).includes(key),false);assert.equal(store.stats().hits,1);
 if(operation==='list_meals'||operation==='get_meal')return;
 const calls=[];const service={from(){return{select(){return this},eq(){return this},is(){return this},maybeSingle:async()=>({data:{id},error:null})}},rpc:async(name,args)=>{calls.push({name,args});return{data:id,error:null}}};
 const call=()=>operation==='log_meal'?logMeal(identity,{caption:'Fixture',time_zone:'UTC'},service):correctMeal(identity,id,'Fixture correction',service);
 if(mode==='read_only'){await assert.rejects(call,e=>e.status===403&&e.message_code==='agentReadOnly');assert.equal(calls.length,0);}else{await call();assert.equal(calls.length,1);assert.equal(operation==='log_meal'?calls[0].args.p_args.p_token_id:calls[0].args.p_token_id,'token-id');assert.equal(calls[0].name,operation==='log_meal'?'publish_authored_post':'agent_correct_meal');}
});
test('revoked read-only keys fail immediately through either transport; one shared counter enforces60',async()=>{
 for(const transport of ['bearer','address']){const store=db('read_only',true);await assert.rejects(()=>transport==='bearer'?tokens.authenticateBearer(request(),1,store):tokens.authenticateAddressKey(key,1,store),e=>e.status===401);assert.equal(store.stats().hits,0);}
 const store=db('read_only');for(let i=0;i<60;i++)await tokens.authenticateAddressKey(key,1,store);await assert.rejects(()=>tokens.authenticateBearer(request(),1,store),e=>e.status===429);
 await assert.rejects(()=>tokens.authenticateBearer(request(),1,db(undefined)),e=>e.status===503,'missing schema must fail closed');
});
test('server creation accepts exactlytwo modes, hashes each key, and defaults existing UI callers toRW',async()=>{
 for(const mode of [undefined,'read_only','read_write']){let row;const store={from(){return{insert(value){row=value;return{select(){return this},single:async()=>({data:{id,name:value.name},error:null})}}}}};const result=await tokens.createToken('owner','Fixture',store,mode);assert.equal(row.mode,mode??'read_write');assert.equal(row.token_hash,tokens.hashToken(result.token));assert.equal(JSON.stringify(row).includes(result.token),false);}
 await assert.rejects(()=>tokens.createToken('owner','Fixture',{},'unknown'),e=>e.status===400);
});
function address(mode,{fail=false}={}){const exported={},logs=[],reads=[],store=db(mode),mocks={'./tokens':{...tokens,authenticateAddressKey:k=>tokens.authenticateAddressKey(mode==='read_write'?k.replace('mfa_read_','mfa_live_'):k,1,store)},'./ops':{listMeals:async identity=>{reads.push(identity);if(fail)throw Error('private request /agent/'+key+'/meals');return{meals:[]}},getMeal:async(identity,meal)=>{reads.push({identity,meal});if(fail)throw Error(key);return{id:meal}}}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/address.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,Response,URL,console:{log:(...x)=>logs.push(x),error:(...x)=>logs.push(x),warn:(...x)=>logs.push(x)},require:n=>{assert.ok(n in mocks,n);return mocks[n]}});return{lib:exported,logs,reads};}
for(const detail of [false,true])test('address reader delegates to existing owned reader with private response headers '+detail,async()=>{const f=address('read_only'),response=await f.lib.readAgentAddress(new Request('https://local/agent/'+key+'/meals'),key,detail?id:undefined);assert.equal(response.status,200);assert.equal(f.reads.length,1);for(const [name,value]of Object.entries(tokens.AGENT_RESPONSE_HEADERS))assert.equal(response.headers.get(name),value);assert.equal(JSON.stringify(await response.json()).includes(key),false);assert.deepEqual(f.logs,[]);});
test('address failures and app-owned error responses never echo or log secret path/header values',async()=>{
 for(const mode of ['read_only','read_write']){const f=address(mode,{fail:true}),response=await f.lib.readAgentAddress(new Request('https://local/agent/'+key+'/meals'),key);assert.equal(response.status,mode==='read_only'?500:403);assert.equal((await response.text()).includes(key),false);assert.deepEqual(f.logs,[]);}
 const failure=new tokens.AgentError('agentReadOnly',403);failure.message='Failed https://local/agent/'+encodeURIComponent(key)+'/meals '+key;const response=tokens.agentErrorResponse(failure);assert.equal((await response.text()).includes(key),false);assert.equal(tokens.redactAgentSecrets('https://local/agent/'+key.replaceAll('A','%41')+'/meals').includes('%41'),false);
 for(const mode of ['read_only','read_write']){const f=address(mode),response=await f.lib.refuseAgentAddressWrite(key);assert.equal(response.status,403);assert.equal(f.reads.length,0);}
});

test('newRO credentials fail closed in the existing old-runtime parser; RW syntax stays unchanged',()=>{const ro=tokens.randomToken('read_only'),rw=tokens.randomToken('read_write'),old=/^Bearer (mfa_live_[A-Za-z0-9]{32})$/i;assert.match(ro,/^mfa_read_[A-Za-z0-9]{32}$/);assert.equal(old.test('Bearer '+ro),false);assert.equal(old.test('Bearer '+rw),true);});

test('prefix and storedmode cannot disagree',async()=>{for(const [credential,mode]of [[key,'read_write'],[key.replace('mfa_read_','mfa_live_'),'read_only']])await assert.rejects(()=>tokens.authenticateBearer(request(credential),1,db(mode,false,credential)),e=>e.status===401);});
test('address parameter failures are caught without secret logging or error echoes',async()=>{
 for(const file of ['src/app/agent/[key]/meals/route.ts','src/app/agent/[key]/meals/[id]/route.ts']){const exported={},logs=[];vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,console:{error:(...x)=>logs.push(x)},require:n=>n==='@/lib/agents/tokens'?tokens:{readAgentAddress:()=>assert.fail('Failed params must not read'),refuseAgentAddressWrite:()=>assert.fail('Failed params must not write')}});for(const method of ['GET','POST']){const response=await exported[method](new Request('https://local/agent/'+key+'/meals'),{params:Promise.reject(Error(key))});assert.equal(response.status,500);assert.equal((await response.text()).includes(key),false);assert.equal(response.headers.get('cache-control'),'no-store');}assert.deepEqual(logs,[]);}
});
for(const mode of ['read_only','read_write'])test('MCP mixed read/write batch admission '+mode,async()=>{
 const exported={};let calls=0,kickoffs=0;const mocks={'@/lib/posts/author-locale':{requestAuthorLocale:async()=>'en'},'@/i18n/machine-messages':{machineMessage:()=>''},'@/lib/agents/request-body':{readAgentText:r=>r.text()},'@/lib/agents/tokens':{...tokens,authenticateMcpBearer:async()=>({userId:'owner',tokenId:'id',mode})},'@/lib/agents/mcp-tools':{AGENT_TOOLS:[]},'@/lib/agents/ops':{callTool:async()=>{calls++;return{}}},'@/lib/agents/kickoff':{kickoffAgentWork:()=>{kickoffs++;}}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/mcp.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,Response,require:n=>{assert.ok(n in mocks,n);return mocks[n]}});const response=await exported.mcpPost(new Request('https://local/mcp',{method:'POST',body:JSON.stringify([{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_meals'}},{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'log_meal',arguments:{caption:'Must be authorized'}}}])}));assert.equal(response.status,mode==='read_only'?403:200);assert.equal(calls,mode==='read_only'?0:2);assert.equal(kickoffs,mode==='read_only'?0:1);
});


test('correction token revocation stays401 while unowned meals stay404',async()=>{
 const identity={userId:'owner',tokenId:'token-id',mode:'read_write'};
 for(const [code,status]of [['PT401',401],['PT403',403],['42501',404],['XX000',503]]){
  let writes=0;const service={from(){return{select(){return this},eq(){return this},is(){return this},maybeSingle:async()=>({data:{id},error:null})}},rpc:async()=>{writes++;return{data:null,error:{code}}}};
  await assert.rejects(()=>correctMeal(identity,id,'Fixture correction',service),e=>e.status===status);
  assert.equal(writes,1);
 }
});
test('address HEAD delegates to the private reader and never the write refusal',async()=>{
 for(const file of ['src/app/agent/[key]/meals/route.ts','src/app/agent/[key]/meals/[id]/route.ts']){
  const exported={},reads=[];const address={readAgentAddress:async(...args)=>{reads.push(args);return new Response(null,{status:200,headers:tokens.AGENT_RESPONSE_HEADERS})},refuseAgentAddressWrite:()=>assert.fail('HEAD must never be treated as a write')};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,require:n=>n==='@/lib/agents/tokens'?tokens:address});
  const request=new Request('https://local/agent/'+key+'/meals',{method:'HEAD'}),response=await exported.HEAD(request,{params:Promise.resolve({key,id})});
  assert.equal(response.status,200);assert.equal(reads.length,1);assert.equal(reads[0][0],request);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 }
});

// An OAuth connection (read_add) may read and log but never correct: a batch
// holding correct_meal is refused whole, before any entry runs (Perplexity 396edea8).
for(const [tools,status,expectCalls] of [[['list_meals','correct_meal'],403,0],[['list_meals','log_meal'],200,2]])test('MCP batch admission read_add: '+tools.join('+'),async()=>{
 const exported={};let calls=0,kickoffs=0;const mocks={'@/lib/posts/author-locale':{requestAuthorLocale:async()=>'en'},'@/i18n/machine-messages':{machineMessage:()=>''},'@/lib/agents/request-body':{readAgentText:r=>r.text()},'@/lib/agents/tokens':{...tokens,authenticateMcpBearer:async()=>({userId:'owner',tokenId:'id',mode:'read_add'})},'@/lib/agents/mcp-tools':{AGENT_TOOLS:[]},'@/lib/agents/ops':{callTool:async()=>{calls++;return{}}},'@/lib/agents/kickoff':{kickoffAgentWork:()=>{kickoffs++;}}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/mcp.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported,Response,require:n=>{assert.ok(n in mocks,n);return mocks[n]}});
 const body=tools.map((name,i)=>({jsonrpc:'2.0',id:i+1,method:'tools/call',params:{name,arguments:name==='log_meal'?{caption:'Tea'}:name==='correct_meal'?{meal_id:'m',caption:'x'}:{}}}));
 const response=await exported.mcpPost(new Request('https://local/mcp',{method:'POST',body:JSON.stringify(body)}));
 assert.equal(response.status,status);assert.equal(calls,expectCalls,'no entry runs when refused');assert.equal(kickoffs,status===403?0:1);
});
