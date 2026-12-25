import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import en from '../messages/en.json' with {type:'json'};
import ja from '../messages/ja.json' with {type:'json'};
import {OWNER_CONNECTIONS_OPEN,projectOwnerAgentConnection,projectOwnerAgentConnections,ownerLastUsedText} from '../src/lib/agents/owner-connection.ts';
import {revokeOwnerToken} from '../src/lib/agents/tokens.ts';
import {canSeeOwnerGuide,ownerGuideHtml} from '../src/lib/agents/guide.ts';
import {legalDocuments} from '../src/lib/legal/content.ts';
import {sectionCopyForLocale} from '../src/lib/admin/console-copy.ts';
const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const id='00000000-0000-4000-8000-000000000001',at='2026-12-09T08:00:00Z';
const key='mfa_own_'+'A'.repeat(32);
const WARNING="This connection reads every account's data: all people, meals, photos, reports, errors and the audit log. Make one only for an agent you run and trust.";
const CAN_READ="It can read: every account's people, meals, photos, reports, errors and the audit log.";
test('owner connection list projection keeps last four only and drops secrets',()=>{
 const projected=projectOwnerAgentConnection({id,name:'Research agent',token_last4:'4f2a',created_at:at,last_used_at:null,revoked_at:null,token_hash:'a'.repeat(64),token:key,address:'https://example.test/mcp/owner/k/'+key});
 assert.deepEqual(projected,{id,name:'Research agent',token_last4:'4f2a',created_at:at,last_used_at:null,revoked_at:null});
 assert.equal(JSON.stringify(projected).includes(key),false);
 assert.equal(JSON.stringify(projected).includes('token_hash'),false);
 assert.throws(()=>projectOwnerAgentConnection({id:'bad',name:'x',token_last4:'4f2a',created_at:at,last_used_at:null,revoked_at:null}));
 assert.throws(()=>projectOwnerAgentConnection({id,name:'x',token_last4:'toolong',created_at:at,last_used_at:null,revoked_at:null}));
 assert.equal(projectOwnerAgentConnections([]).length,0);
 assert.equal(ownerLastUsedText('en',null,'UTC',new Date(at)),null);
 assert.equal(ownerLastUsedText('en','2026-12-09T08:12:00Z','UTC',new Date('2026-12-09T12:00:00Z')),'8:12 AM');
 assert.equal(ownerLastUsedText('en','2026-12-02T08:12:00Z','UTC',new Date(at)),'Dec 2');
});
test('warning words match the amendment exactly in EN and JA messages',()=>{
 assert.equal(en.adminConsole.ownerAgentsWarning,WARNING);
 assert.equal(en.adminConsole.ownerAgentsCanRead,CAN_READ);
 assert.ok(ja.adminConsole.ownerAgentsWarning.length>0);
 assert.ok(ja.adminConsole.ownerAgentsCanRead.length>0);
 assert.notEqual(ja.adminConsole.ownerAgentsWarning,en.adminConsole.ownerAgentsWarning);
 assert.deepEqual(Object.keys(en.adminConsole).sort(),Object.keys(ja.adminConsole).sort());
});
function loadServerAction({owner=true,open=true,row={id},dbError=null,revokeResult=null}={}){
 const calls=[],exports={};
 const db={from(table){assert.equal(table,'agent_tokens');const filters=[];const chain={select(){return chain;},eq(column,value){filters.push([column,value]);return chain;},maybeSingle:async()=>({data:row,error:dbError})};return{...chain,get filters(){return filters;}};}};
 const mocks={
  'next/cache':{revalidatePath:path=>calls.push(['revalidate',path])},
  '@/lib/admin/owner':{requireConsoleOwner:async()=>{calls.push(['guard']);if(!owner)throw Error('404');return{user:{id:'owner-id'}};}},
  '@/lib/supabase/admin':{createAdminClient:()=>{calls.push(['db']);return db;}},
  '@/lib/agents/tokens':{
   createToken:async(...args)=>{calls.push(['createToken',...args]);return{id:'token-new',name:args[1],token:key,mode:'read_only',access_kind:'owner',expires_at:null};},
   revokeToken:async(dbArg,id)=>{calls.push(['revokeToken',id]);},
   revokeOwnerToken:async(dbArg,args)=>{calls.push(['revokeOwnerToken',args.userId,args.tokenId]);if(revokeResult)return revokeResult;return row&&args.tokenId===row.id&&args.userId==='owner-id'?{ok:true}:{ok:false,reason:'not_found'};},
   AgentError:class extends Error{constructor(code,status=400){super(code);this.message_code=code;this.status=status;}},
  },
  '@/lib/agents/owner-connection':{OWNER_CONNECTIONS_OPEN:open},
  '@/lib/limits/user-cap':{capUser:async(id,route)=>{calls.push(['cap',id,route]);return null;}},
  '@/lib/posts/items':{isUuid:v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)},
 };
 const source=ts.transpileModule(fs.readFileSync('src/app/admin/access/owner-agents-actions.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,require:name=>{assert.ok(name in mocks,name);return mocks[name];}});
 return {exports,calls,db};
}
test('owner connection actions require the owner and create only read-only owner tokens',async()=>{
 const denied=loadServerAction({owner:false});
 await assert.rejects(()=>denied.exports.createOwnerAgentAction('Research agent'),/404/);
 await assert.rejects(()=>denied.exports.revokeOwnerAgentAction(id),/404/);
 assert.deepEqual(denied.calls,[['guard'],['guard']]);
 const allowed=loadServerAction({owner:true});
 const created=await allowed.exports.createOwnerAgentAction('Research agent');
 assert.equal(created.token,key);
 assert.deepEqual(allowed.calls[0],['guard']);
 assert.deepEqual(allowed.calls[1],['cap','owner-id','agent_connection']);
 assert.deepEqual(allowed.calls[2],['db']);
 assert.deepEqual(allowed.calls[3],['createToken','owner-id','Research agent',allowed.calls[3][3],'read_only','owner']);
 assert.deepEqual(allowed.calls[4],['revalidate','/admin/access']);
});
test('#1958 making an owner connection is refused until its new sheet ships, and revoking still works',async()=>{
 assert.equal(OWNER_CONNECTIONS_OPEN,false);
 const closed=loadServerAction({open:false});
 assert.equal((await closed.exports.createOwnerAgentAction('Research agent')).message_code,'route_e9844fc0e758');
 assert.deepEqual(closed.calls,[['guard']]);
 assert.equal((await closed.exports.revokeOwnerAgentAction(id)).ok,true);
});
test('owner revoke action is scoped to the signed-in owner and owner-kind tokens',async()=>{
 const allowed=loadServerAction({owner:true,row:{id}});
 const result=await allowed.exports.revokeOwnerAgentAction(id);
 assert.equal(result.ok,true);
 assert.deepEqual(allowed.calls.filter(call=>call[0]==='revokeOwnerToken'),[['revokeOwnerToken','owner-id',id]]);
 assert.ok(allowed.calls.some(call=>call[0]==='revalidate'&&call[1]==='/admin/access'));
 const foreign=loadServerAction({owner:true,row:null});
 const missing=await foreign.exports.revokeOwnerAgentAction(id);
 assert.equal(missing.message_code,'route_4441b4b45947');
 assert.equal(foreign.calls.some(call=>call[0]==='revalidate'),false);
 const unavailable=loadServerAction({owner:true,revokeResult:{ok:false,reason:'unavailable'}});
 assert.equal((await unavailable.exports.revokeOwnerAgentAction(id)).message_code,'route_55b90e3fb6ef');
 assert.equal(unavailable.calls.some(call=>call[0]==='revalidate'),false);
 const invalid=loadServerAction({owner:true});
 assert.equal((await invalid.exports.revokeOwnerAgentAction('not-an-id')).message_code,'route_4441b4b45947');
 assert.equal(invalid.calls.some(call=>call[0]==='db'),false);
});
test('revokeOwnerToken reports ok, not_found and unavailable for its failure results',async()=>{
 const chain=({row,selectError=null,revokeError=null}={})=>{
  const filters=[];let calls=0;
  const db={from(table){assert.equal(table,'agent_tokens');const c={
   select(){return c;},
   eq(column,value){filters.push([column,value]);return c;},
   update(){return c;},
   is(){return c;},
   maybeSingle:async()=>{calls++;return calls===1?{data:row,error:selectError}:{data:revokeError?null:row,error:revokeError};},
  };return c;}};
  return {db,filters};
 };
 const ok=chain({row:{id}});
 assert.deepEqual(await revokeOwnerToken(ok.db,{userId:'owner-id',tokenId:id}),{ok:true});
 assert.deepEqual(ok.filters.slice(0,3),[['id',id],['user_id','owner-id'],['access_kind','owner']]);
 const missing=chain({row:null});
 assert.deepEqual(await revokeOwnerToken(missing.db,{userId:'owner-id',tokenId:id}),{ok:false,reason:'not_found'});
 const down=chain({selectError:{code:'XX000'}});
 assert.deepEqual(await revokeOwnerToken(down.db,{userId:'owner-id',tokenId:id}),{ok:false,reason:'unavailable'});
 const raced=chain({row:{id},revokeError:{code:'XX000'}});
 assert.deepEqual(await revokeOwnerToken(raced.db,{userId:'owner-id',tokenId:id}),{ok:false,reason:'not_found'});
});
function loadAccessPage({role='owner',connections=[],locale='en'}={}){
 const cache=new Map(),calls=[];
 const copy=en.adminConsole;
 function load(file){
  if(cache.has(file))return cache.get(file);
  const exports={},source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  cache.set(file,exports);
  vm.runInNewContext(source,{exports,Date,Intl,URLSearchParams,setTimeout,clearTimeout,require(name){
   if(['react','react/jsx-runtime'].includes(name))return require(name);
   if(name==='server-only')return{};
   if(name==='@/lib/brand')return{APP_NAME:'No Excuses Food App',SITE_URL:'https://example.test'};
   if(name==='@/i18n/format')return{formatDate:(locale,value,zone,options)=>new Intl.DateTimeFormat(locale,{...options,timeZone:zone}).format(value)};
   if(name==='@/lib/admin/console-copy')return{consoleCopy:copy,sectionCopyForLocale};
   if(name==='next/link')return{default:({children,...props})=>React.createElement('a',props,children)};
   if(name==='next/server')return{connection:async()=>{}};
   if(name==='next/navigation')return{notFound:()=>{throw Error('404');},redirect:()=>{throw Error('REDIRECT');},useRouter:()=>({refresh(){}})};
   if(name==='next-intl/server')return{getTimeZone:async()=>'UTC',getLocale:async()=>locale};
   if(name==='@/lib/admin/owner')return{requireOwner:async()=>({user:{id:'owner-id',email:'owner@example.test'},role})};
   if(name==='@/lib/admin/page-open')return{requireAdminPageOpen:async()=>'11111111-1111-4111-8111-111111111111'};
   if(name==='@/lib/cancellation')return{abortSignals:{scope:()=>{const c=new AbortController();return{signal:c.signal,abort(){},dispose(){}};}}};
   if(name==='@/lib/admin/console')return{readConsoleAccess:async()=>[{id,handle:'legacy',display_name:null,role:'admin',since:null,added_by_owner:false}],readOwnerAgentConnections:async(ownerId,signal)=>{calls.push(['connections',ownerId,Boolean(signal)]);return connections;}};
   if(name.includes('console-presentation'))return load('src/app/admin/console-presentation.tsx');
   if(name==='./OwnerAgentConnections')return load('src/app/admin/access/OwnerAgentConnections.tsx');
   if(name==='./owner-agents-actions')return{createOwnerAgentAction:async()=>({message_code:'fixture'}),revokeOwnerAgentAction:async()=>({ok:true})};
   if(name==='@/lib/agents/owner-connection')return load('src/lib/agents/owner-connection.ts');
   throw Error(name);
  }});
  return exports;
 }
 return {load,calls};
}
async function renderAccess(options){const {load,calls}=loadAccessPage(options),Page=load('src/app/admin/access/page.tsx').default,outer=Page({}),inner=outer.props.children;return{html:renderToStaticMarkup(await inner.type(inner.props)),calls};}
const decode=html=>html.replaceAll('&#x27;',"'").replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>');
test('Access page shows Agent connections only to the owner, without secrets or addresses',async()=>{
 const connections=[
  {id,name:'Research agent',token_last4:'4f2a',created_at:'2026-12-09T08:00:00Z',last_used_at:null,revoked_at:null},
  {id:'00000000-0000-4000-8000-000000000002',name:'Backup reader',token_last4:'9c71',created_at:'2026-11-21T08:00:00Z',last_used_at:null,revoked_at:'2026-12-02T08:00:00Z'},
 ];
 const owner=await renderAccess({role:'owner',connections});
 const ownerText=decode(owner.html);
 for(const text of['Agent connections','Connections that let an AI agent read the whole app. Only the owner sees this section.',WARNING,'Research agent','ends 4f2a','Never used','Revoke','Backup reader','Revoked'])assert.ok(ownerText.includes(text),text);
 assert.ok(owner.calls.some(call=>call[0]==='connections'&&call[1]==='owner-id'));
 assert.equal(owner.html.includes('token_hash'),false);
 assert.equal(owner.html.includes(key),false);
 assert.equal(owner.html.includes('/mcp/owner/k/'),false);
 assert.equal(ownerText.includes('Connect another agent'),false);
 assert.ok(owner.html.includes('<button'));
 const admin=await renderAccess({role:'admin',connections});
 const adminText=decode(admin.html);
 assert.equal(adminText.includes('Agent connections'),false);
 assert.equal(adminText.includes(WARNING),false);
 assert.equal(admin.html.includes('Research agent'),false);
 assert.equal(admin.html.includes('<button'),false);
 assert.equal(admin.calls.some(call=>call[0]==='connections'),false);
});
test('the warning repeats in the section, create dialog and made-once screen',()=>{
 const source=fs.readFileSync('src/app/admin/access/OwnerAgentConnections.tsx','utf8');
 assert.equal((source.match(/<OwnerConnectionWarning text=\{copy\.ownerAgentsWarning\}\/>/g)??[]).length,3);
 assert.equal(source.includes('console.log'),false);
});
test('empty owner list shows the empty state, and no connect button while connections are off',async()=>{
 const {html}=await renderAccess({role:'owner',connections:[]});
 assert.ok(html.includes('No agent connections'));
 for(const text of['Connect an agent','<button'])assert.equal(html.includes(text),false,'nothing offers a connection that would be refused: '+text);
});
test('Japanese section speaks Japanese while the console frame stays English',async()=>{
 const {html}=await renderAccess({role:'owner',connections:[],locale:'ja'});
 const text=decode(html);
 assert.ok(text.includes('Admin access'));
 for(const key of['ownerAgentsHeading','ownerAgentsIntro','ownerAgentsWarning','ownerAgentsEmptyTitle'])assert.ok(text.includes(ja.adminConsole[key]),key);
 assert.equal(text.includes('Agent connections'),false);
 const section=sectionCopyForLocale('ja');
 for(const key of['ownerAgentsConnect','ownerAgentsConnectAnother','ownerAgentsCreatedTitle','ownerAgentsCopyNow','ownerAgentsCopyAddress','ownerAgentsCopied','ownerAgentsShownOnce','ownerAgentsStep1','ownerAgentsStep2','ownerAgentsDone','ownerAgentsLeaveBeforeCopy','ownerAgentsRevokeTitle','ownerAgentsRevokeExplanation','ownerAgentsRevokeConnection','ownerAgentsConnectionRevoked'])assert.equal(section[key],ja.adminConsole[key],key);
});
function loadGuideRoute({user={id:'owner-id'},role='owner',authError=null,profileError=null}={}){
 const calls=[],exports={};
 const client={auth:{getUser:async()=>{calls.push(['getUser']);return{data:{user:authError?null:user},error:authError};}},from(table){assert.equal(table,'profiles');const chain={select(){return chain;},eq(){return chain;},maybeSingle:async()=>({data:role===null?null:{role},error:profileError})};return chain;}};
 const brand={APP_NAME:'No Excuses Food App',SITE_URL:'https://example.test'};
 const guideExports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/agents/guide.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:guideExports,require:name=>{assert.equal(name,'@/lib/brand');return brand;}});
 const mocks={
  '@/lib/brand':brand,
  '@/lib/agents/guide':guideExports,
  '@/i18n/format':{formatDate:(locale,value,zone,options)=>new Intl.DateTimeFormat(locale,{...options,timeZone:zone}).format(value)},
  '@/lib/supabase/server':{createClient:async()=>{calls.push(['createClient']);return client;}},
 };
 const source=ts.transpileModule(fs.readFileSync('src/app/agents/guide/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,Promise,URL,Response,require:name=>{assert.ok(name in mocks,name);return mocks[name];}});
 return {exports,calls};
}
test('/agents/guide redirects non-owners and shows the owner section with the address shape to the owner',async()=>{
 const anonymous=loadGuideRoute();
 const redirect=await anonymous.exports.GET(new Request('https://example.test/agents/guide'));
 assert.equal(redirect.status,308);assert.equal(redirect.headers.get('location'),'https://example.test/api');
 assert.deepEqual(anonymous.calls,[]);
 const cookie='sb-fixture-auth-token=base64-session';
 const admin=loadGuideRoute({role:'admin'});
 const adminResponse=await admin.exports.GET(new Request('https://example.test/agents/guide',{headers:{cookie}}));
 assert.equal(adminResponse.status,308);assert.equal(adminResponse.headers.get('location'),'https://example.test/api');
 const denied=loadGuideRoute({authError:Error('expired')});
 assert.equal((await denied.exports.GET(new Request('https://example.test/agents/guide',{headers:{cookie}}))).status,308);
 const owner=loadGuideRoute({role:'owner'});
 const response=await owner.exports.GET(new Request('https://example.test/agents/guide',{headers:{cookie}}));
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
 const html=await response.text();
 for(const text of['Owner agent connection','https://example.test/mcp/owner</code>','Authorization: Bearer &lt;key&gt;','30 days','Admin access','They are two separate fields.',WARNING,'60 calls a minute'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/mfa_own_[A-Za-z0-9]{8,}/);
});
test('canSeeOwnerGuide reads the profile role through the db client and reports each result',async()=>{
 const db=(result)=> ({from(table){assert.equal(table,'profiles');const chain={select(){return chain;},eq(){return chain;},maybeSingle:async()=>result};return chain;}});
 assert.deepEqual(await canSeeOwnerGuide(db({data:{role:'owner'},error:null}),'owner-id'),{ok:true,role:'owner'});
 assert.deepEqual(await canSeeOwnerGuide(db({data:{role:'admin'},error:null}),'admin-id'),{ok:false,reason:'not_owner'});
 assert.deepEqual(await canSeeOwnerGuide(db({data:{role:'user'},error:null}),'user-id'),{ok:false,reason:'not_owner'});
 assert.deepEqual(await canSeeOwnerGuide(db({data:null,error:null}),'missing-id'),{ok:false,reason:'not_owner'});
 assert.deepEqual(await canSeeOwnerGuide(db({data:null,error:{message:'down'}}),'owner-id'),{ok:false,reason:'unavailable'});
 const html=ownerGuideHtml('https://example.test');
 for(const text of['Owner agent connection','https://example.test/mcp/owner</code>','Authorization: Bearer &lt;key&gt;','30 days',WARNING,'60 calls a minute'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/mfa_own_[A-Za-z0-9]{8,}/);
});
test('privacy page states the owner and granted people can read account and meal data and every read is recorded in EN and JA',()=>{
 for(const lang of['en','ja']){
  const sentence=lang==='en'?en.privacyOwnerAccess:ja.privacyOwnerAccess;
  assert.ok(sentence.length>0);
  const paragraphs=legalDocuments[lang].privacy.sections.flatMap(section=>section.paragraphs);
  assert.ok(paragraphs.includes(sentence),lang);
 }
 assert.match(en.privacyOwnerAccess,/owner/i);
 assert.match(en.privacyOwnerAccess,/every read is recorded/i);
 assert.match(ja.privacyOwnerAccess,/オーナー/);
 assert.match(ja.privacyOwnerAccess,/記録/);
});
