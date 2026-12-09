import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';import vm from 'node:vm';
const source=fs.readFileSync('src/lib/admin/people.ts','utf8'),code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({owner=true,failed=false,providerData=['email'],pages={},failedPage=null}={}){const events=[],exports={},user={id:'fixture',created_at:'2026-11-25T00:00:00Z',email:'PRIVATE_EMAIL',last_sign_in_at:null,email_confirmed_at:null,identities:[{provider:'email',identity_data:{email:'PRIVATE_IDENTITY_EMAIL'}}],app_metadata:{providers:providerData},user_metadata:{caption:'PRIVATE_METADATA',providers:['PRIVATE_USER_PROVIDER']}};
 const result=()=>failed?{data:null,error:Error('PRIVATE_ERROR')}:{data:{users:[user],total:120,user},error:null};
 const admin={auth:{admin:{listUsers:async params=>{events.push(['list',params]);return result();},getUserById:async id=>{events.push(['person',id]);return result();}}},rpc:async(name,params)=>{events.push(['rpc',name,params]);return failed||params.p_page===failedPage?{data:null,error:Error('private')}:{data:pages[params.p_page]??{metadata:[]},error:null};}};
 vm.runInNewContext(code,{exports,require(name){if(name==='server-only')return{};if(name==='./owner')return{requireOwner:async()=>{events.push('guard');if(!owner)throw Error('404');}};if(name==='@/lib/supabase/admin')return{createAdminClient:()=>{events.push('service');return admin;}};throw Error(name);},Date});return{api:exports,events};}
for(const name of ['readPeopleAccounts','readPeopleStats','readPersonAccount'])for(const owner of [false,true])test(name+' verifies role before service construction, owner='+owner,async()=>{const f=fixture({owner});const args={readPeopleAccounts:[1],readPeopleStats:['UTC',[],1],readPersonAccount:['fixture']}[name];if(owner){await f.api[name](...args);assert.equal(f.events[0],'guard');assert.equal(f.events[1],'service');}else{await assert.rejects(f.api[name](...args),/404/);assert.deepEqual(f.events,['guard']);}});
test('Auth pagination is explicit; account list is projected without email or arbitrary metadata',async()=>{const f=fixture(),r=await f.api.readPeopleAccounts(12);assert.equal(r.ok,true);assert.equal(r.total,120);assert.equal(f.events[2][1].page,12);assert.equal(f.events[2][1].perPage,50);assert.ok(!JSON.stringify(r).includes('PRIVATE'));assert.equal(r.accounts[0].confirmed,false);});
test('only guarded one-person Auth reader returns email',async()=>{const f=fixture(),r=await f.api.readPersonAccount('fixture');assert.equal(r.person.email,'PRIVATE_EMAIL');assert.ok(!JSON.stringify(r).includes('PRIVATE_METADATA'));assert.ok(!JSON.stringify(r).includes('PRIVATE_IDENTITY_EMAIL'));});
for(const name of ['readPeopleAccounts','readPeopleStats','readPersonAccount'])test(name+' keeps read errors separate from empty/zero',async()=>{const f=fixture({failed:true});const r=await f.api[name](...({readPeopleAccounts:[1],readPeopleStats:['UTC',[],1],readPersonAccount:['fixture']}[name]));assert.equal(r.ok,false);assert.deepEqual(Object.keys(r),['ok']);});
test('page input is bounded without executing a query',()=>{const f=fixture();for(const p of ['-1','0','NaN','1.2','100001','9007199254740993',undefined])assert.equal(f.api.peoplePage(p),1);assert.equal(f.api.peoplePage('12'),12);assert.deepEqual(f.events,[]);});
test('old queue statistics reader also refuses a direct non-owner call before service construction',async()=>{
 const exports={},events=[],source=fs.readFileSync('src/lib/admin/stats.ts','utf8');vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require(name){if(name==='server-only')return{};if(name==='./owner')return{requireOwner:async()=>{events.push('guard');throw Error('404');}};if(name==='@/lib/supabase/admin')return{createAdminClient:()=>{events.push('service');throw Error('must not run');}};if(name==='./error-code')return{adminErrorCode:()=>null};throw Error(name);},Date});await assert.rejects(exports.getQueueStats(),/404/);assert.deepEqual(events,['guard']);
});

for(const value of [null,'email',['unknown'],['email',5],{},['custom:unmapped']])test('unrecognised Auth provider metadata is Not recorded: '+JSON.stringify(value),async()=>{const r=await fixture({providerData:value}).api.readPeopleAccounts(1);assert.equal(r.accounts[0].providers.length,0);});
test('one Auth-owned provider source is used by list and detail',async()=>{const f=fixture();assert.equal((await f.api.readPeopleAccounts(1)).accounts[0].providers.join(','),'email');assert.equal((await f.api.readPersonAccount('fixture')).person.providers.join(','),'email');});


const summary=(suffix)=>({counts:{signup:101,today:101,week:101,error:101},groups:['signup','today','week','error'].map(kind=>({kind,id:kind+suffix,handle:kind+suffix,at:'2026-12-09'})),daily:[{day:suffix}],metadata:[{id:suffix}],person_errors:[],person_error_count:0,person_agent:[]});
test('overview page2 replaces only the selected group, with page1 signup and activity cards retained',async()=>{
 const first=summary('-first'),second=summary('-second'),f=fixture({pages:{1:first,2:second}});
 const result=await f.api.readPeopleOverview('UTC',['account-page12'],'today',2);
 assert.equal(result.ok,true);assert.deepEqual(Array.from(result.stats.groups,row=>row.id),['signup-first','week-first','error-first','today-second']);
 assert.equal(result.stats.counts,first.counts);assert.equal(result.stats.daily,first.daily);assert.equal(result.stats.metadata,first.metadata);
 const calls=f.events.filter(e=>Array.isArray(e)&&e[0]==='rpc');assert.deepEqual(calls.map(e=>e[2].p_page),[1,2]);
 assert.deepEqual(calls[0][2].p_ids,['account-page12']);assert.equal(calls[1][2].p_ids.length,0);assert.equal(calls[0][2].p_now,calls[1][2].p_now);
});
for(const group of ['signup','today','week','error'])test('overview selects only '+group+' page2',async()=>{
 const f=fixture({pages:{1:summary('-first'),2:summary('-second')}}),result=await f.api.readPeopleOverview('UTC',[],group,2);
 for(const row of result.stats.groups)assert.equal(row.id,row.kind+(row.kind===group?'-second':'-first'));
});
for(const group of [undefined,'all','TODAY','today&group=signup',['today'],{}])test('invalid group keeps every card on page1 without a second RPC: '+JSON.stringify(group),async()=>{
 const f=fixture({pages:{1:summary('-first')}}),r=await f.api.readPeopleOverview('UTC',[],group,2);
 assert.equal(r.ok,true);assert.equal(f.events.filter(e=>Array.isArray(e)&&e[0]==='rpc').length,1);assert.equal(f.api.peopleGroup(group),null);
});
test('first selected page needs one read; a failed selected read is unavailable rather than mislabeled page1',async()=>{
 const f=fixture({pages:{1:summary('-first')}});await f.api.readPeopleOverview('UTC',[],'today',1);assert.equal(f.events.filter(e=>Array.isArray(e)&&e[0]==='rpc').length,1);
 const failed=fixture({pages:{1:summary('-first')},failedPage:2});assert.equal((await failed.api.readPeopleOverview('UTC',[],'today',2)).ok,false);
});
test('summary and account hrefs preserve account and selected group paging; invalid groups never enter links',()=>{
 const {peopleHref}=fixture().api;
 assert.equal(peopleHref(12,'signup',2),'/admin/people?page=12&group=signup&groupPage=2');
 assert.equal(peopleHref(13,'today',2),'/admin/people?page=13&group=today&groupPage=2');
 assert.equal(peopleHref(12,'today&group=error',2),'/admin/people?page=12');assert.equal(peopleHref(12,null,9),'/admin/people?page=12');
 assert.equal(peopleHref(-1,'week',-2),'/admin/people?page=1&group=week&groupPage=1');
});
