import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import * as audience from '../src/lib/sharing/audience.ts';
import * as visibility from '../src/lib/social/visibility.ts';
import * as cancellation from '../src/lib/cancellation.ts';
const actor='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const source=path=>ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function fixture({status='queued',owner=actor,start='everyone',mode='normal',locale=null}={}){
 let value=start,tree,cells=[],index=0,dirty=false;const calls=[],updates=[],effects=[];
 const db={auth:{getUser:async()=>({data:{user:{id:actor}}})},rpc:async(name,args)=>{assert.equal(name,'set_meal_visibility');assert.equal(args.p_post_id,id);if(owner!==actor)return{data:null,error:{code:'42501'}};value=args.p_visibility;updates.push({status,value});return{data:{id,visibility:value},error:null};},from:table=>{assert.equal(table,'posts');const filters=[];const query={select:()=>query,eq:(key,v)=>{filters.push([key,v]);return query;},is:(key,v)=>{assert.equal(key,'deleted_at');assert.equal(v,null);return query;},maybeSingle:async()=>{assert.ok(filters.some(([k,v])=>k==='id'&&v===id));assert.ok(filters.some(([k,v])=>k==='user_id'&&v===actor));if(owner!==actor)return{data:null,error:null};return{data:{id,visibility:value},error:null};}};return query;}};
 const route={};vm.runInNewContext(source('src/app/api/posts/[id]/visibility/route.ts'),{exports:route,Response,require:name=>{if(name==='@/lib/supabase/server')return{createClient:async()=>db};if(name==='@/lib/posts/items')return{isUuid:v=>v===id};if(name==='@/lib/social/visibility')return visibility;throw Error(name);}});
 const hooks={useState(initial){const n=index++;if(!(n in cells))cells[n]=initial;return[cells[n],v=>{cells[n]=typeof v==='function'?v(cells[n]):v;dirty=true;}];},useRef(initial){const n=index++;return cells[n]??={current:initial};},useSyncExternalStore(){return true;},useEffect(fn){const n=index++;if(!(n in cells)){cells[n]=true;effects.push(fn);}}};
 const api={};const jsx=(type,props)=>({type,props});
 vm.runInNewContext(source('src/components/social/MealVisibilityControl.tsx'),{exports:api,fetch:async(url,init={})=>{const method=init.method??'GET';calls.push(method);const request=new Request('https://app.invalid'+url,{...init});const result=await route[method](request,{params:Promise.resolve({id})});if(method==='PATCH'&&mode==='lost')throw Error('lost response after commit');if(method==='PATCH'&&mode==='wrong')return Response.json({id:'other',visibility:value});return result;},require:name=>{
  if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useTranslations:namespace=>key=>locale?namespace.split('.').reduce((v,k)=>v[k],JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')))[key]:namespace+'.'+key};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
  if(name==='@/components/ui/Icon')return{Icon:'Icon'};
  if(name==='./AudienceSheet')return{default:'AudienceSheet',AudienceIcon:'AudienceIcon'};
  if(name==='@/lib/cancellation')return cancellation;if(name==='@/lib/sharing/audience')return audience;
  throw Error(name);
 }});
 function render(){index=0;dirty=false;tree=api.default({postId:id,visibility:start});while(effects.length)effects.shift()();}
 async function flush(){for(let n=0;n<12;n++){await new Promise(setImmediate);if(dirty)render();}}
 function nodes(node=tree){const walk=n=>{if(Array.isArray(n))return n.flatMap(walk);if(!n||typeof n!=='object')return[];return[n,...walk(n.props?.children)];};return walk(node);}
 const sheet=()=>nodes().find(n=>n.type==='AudienceSheet');const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):n??'';
 const button=key=>nodes().find(n=>n.type==='button'&&text(n.props.children)==='post.share.'+key);
 render();return{calls,updates,flush,nodes,sheet,button,async open(){nodes().find(n=>n.type==='button').props.onClick();await flush();},async choose(v){sheet().props.onSelect(v);await flush();},text};
}
for(const status of ['queued','processing','needs_input','failed'])test(`${status} owner can narrow before readiness without share transports`,async()=>{
 const f=fixture({status});await f.open();assert.equal(f.sheet().props.disabled,false);await f.choose('only_me');assert.deepEqual(f.updates,[{status,value:'only_me'}]);assert.deepEqual(f.calls,['GET','PATCH']);assert.equal(f.sheet().props.open,false);assert.equal(f.nodes().some(n=>n.type==='a'||n.type==='img'),false);
});
test('nonowner inspection refuses the editor and never writes',async()=>{const f=fixture({owner:'foreign'});await f.open();assert.equal(f.sheet().props.disabled,true);await f.choose('only_me');assert.deepEqual(f.calls,['GET']);assert.deepEqual(f.updates,[]);assert.ok(f.nodes().some(n=>n.props?.role==='alert'));});
test('widening requires confirmation and cancel writes nothing',async()=>{const f=fixture({start:'only_me'});await f.open();await f.choose('everyone');assert.deepEqual(f.calls,['GET']);f.button('cancelShare').props.onClick();await f.flush();assert.deepEqual(f.updates,[]);await f.choose('everyone');await f.button('makePublic').props.onClick();await f.flush();assert.deepEqual(f.updates,[{status:'queued',value:'everyone'}]);});
for(const mode of ['lost','wrong'])test(`${mode} save outcome locks stale handlers until authenticated reinspection`,async()=>{
 const f=fixture({start:'only_me',mode});await f.open();await f.choose('everyone');const stale=f.button('makePublic').props.onClick;await stale();await f.flush();assert.equal(f.sheet().props.disabled,true);assert.equal(f.sheet().props.value,'only_me');await stale();await f.choose('followers');assert.equal(f.updates.length,1);f.sheet().props.onClose();await f.flush();await f.open();assert.equal(f.sheet().props.value,'everyone');assert.equal(f.sheet().props.disabled,false);assert.deepEqual(f.calls,['GET','PATCH','GET']);
});
test('owner-only non-ready editor is mounted in the real detail and ready share remains gated',()=>{
 const detail=readFileSync(new URL('../src/components/PostDetail.tsx',import.meta.url),'utf8');assert.match(detail,/owner&&\(detail.post.status!=='ready'\|\|detail.post.visibility!=='everyone'\)&&<MealVisibilityControl/);
 const header=readFileSync(new URL('../src/components/PostDetailHeader.tsx',import.meta.url),'utf8');assert.match(header,/owner&&\(post\?\.status\?\?status\)==='ready'&&post\?\.visibility==='everyone'&&post.share_code&&<MealShare/);
});

function renderedNodes(node){if(Array.isArray(node))return node.flatMap(renderedNodes);if(!node||typeof node!=='object')return[];if(node.type==='AudienceSheet'&&!node.props.open)return[];return[node,...renderedNodes(node.props?.children)];}
for(const locale of ['en','ja']){
 test(locale+' acknowledges only the exact saved receipt outside the closed sheet',async()=>{const f=fixture({locale});await f.open();assert.equal(renderedNodes(f.nodes()[0]).some(n=>n.props?.role==='status'),false);await f.choose('only_me');assert.equal(f.sheet().props.open,false);const status=renderedNodes(f.nodes()[0]).find(n=>n.props?.role==='status');assert.ok(status,'Saved must remain rendered after sheet close');const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));assert.equal(f.text(status),messages.post.share.audienceSaved);});
 test(locale+' inspection refusal explains a read failure without claiming an uncertain write',async()=>{const f=fixture({locale,owner:'foreign'});await f.open();const alert=f.nodes().find(n=>n.props?.role==='alert');const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));assert.equal(f.text(alert),messages.post.share.audienceReadFailed);assert.deepEqual(f.calls,['GET']);assert.equal(f.sheet().props.disabled,true);});
 test(locale+' uncertain receipt directs to this editor and never announces Saved',async()=>{const f=fixture({locale,mode:'lost'});await f.open();await f.choose('only_me');const alert=f.nodes().find(n=>n.props?.role==='alert');const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));assert.equal(f.text(alert),messages.post.share.audienceEditorSaveUnconfirmed);assert.equal(f.nodes().some(n=>n.props?.role==='status'),false);assert.equal(f.sheet().props.disabled,true);});
}
