import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {socialSearchQuery} from '../src/lib/social/visibility.ts';
import {followNameKey} from '../src/lib/social/follow-name.ts';
import * as names from '../src/lib/social/display-name.ts';
function find(node,type){if(Array.isArray(node)){for(const child of node){const found=find(child,type);if(found)return found;}}else if(node?.props){if(node.type===type)return node;return find(node.props.children,type);}return null;}
const source=ts.transpileModule(readFileSync(new URL('../src/components/social/PeopleSearch.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function fixture({initialQuery='',locale='en',autoMount=true,connections=[],fetchImpl=async()=>({ok:true,json:async()=>({people:[]})})}={}){
 const calls=[],exports={},states=[],refs=[],effects=[],microtasks=[];let stateIndex=0,refIndex=0,first=true,tree;
 const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 const jsx=(type,props)=>({type,props});
 vm.runInNewContext(source,{exports,AbortController,queueMicrotask:fn=>microtasks.push(fn),fetch:(url,init)=>{calls.push({url,init});return fetchImpl(url,init);},require(name){
  if(name==='react')return{useState:v=>{const index=stateIndex++;if(!(index in states))states[index]=typeof v==='function'?v():v;return[states[index],value=>{states[index]=typeof value==='function'?value(states[index]):value;}];},useRef:v=>{const index=refIndex++;return refs[index]??=( {current:v});},useEffect:fn=>{if(first)effects.push(fn);},useCallback:f=>f};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useTranslations:namespace=>(key,values={})=>{let text=key.split('.').reduce((v,k)=>v?.[k],messages[namespace])??key;for(const[k,v]of Object.entries(values))text=text.replace('{'+k+'}',String(v));return text;}};
  if(name==='next/navigation')return{useRouter:()=>({})};
  if(name==='@/lib/social/display-name')return names;
  if(name==='@/lib/auth/fetch-as')return{fetchAs:(_person,url,init)=>{calls.push({url,init});return fetchImpl(url,init);}};if(name==='@/lib/auth/use-drawn-for')return{useDrawnFor:()=>({current:'viewer'})};
  if(name==='@/lib/social/follow-name')return{followNameKey};
  if(name==='@/lib/social/visibility')return{socialSearchQuery};
  if(['next/link','@/components/Avatar','./SearchTabs','./ExampleMark'].includes(name))return{default:name};
  if(name==='@/components/ui/Button')return{Button:'button'};if(name==='@/components/UndoToast')return{default:({text,role})=>({type:'p',props:{role,children:text}})};if(name==='@/components/ui/ActionButton')return{ActionButton:'button'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  throw Error('Unexpected dependency '+name);
 }});
 const render=()=>{stateIndex=0;refIndex=0;tree=exports.default({initialQuery,ownHandle:'owner',connections});first=false;return tree;};
 const cleanups=[];let mounted=false;
 const mount=()=>{if(mounted)return;mounted=true;for(const effect of effects){const cleanup=effect();if(cleanup)cleanups.push(cleanup);}};
 const flush=()=>{for(const task of microtasks.splice(0))task();render();};
 render();if(autoMount){mount();flush();render();}
 return{calls,render,mount,flush,unmount:()=>{for(const cleanup of cleanups)cleanup();},input:()=>find(render(),'input'),hint:()=>find(render(),'p'),type(value){find(render(),'input').props.onChange({target:{value}});render();},submit(){find(render(),'form').props.onSubmit({preventDefault(){}});render();},clear(){find(render(),'button').props.onClick();render();}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
for(const locale of ['en','ja'])test(`People Search result buttons name each person in ${locale}`,async()=>{
 const handles=['reader','requested','following'];
 const f=fixture({locale,connections:[
  {direction:'outgoing',handle:'requested',status:'pending'},
  {direction:'outgoing',handle:'following',status:'accepted'},
 ],fetchImpl:async()=>({ok:true,json:async()=>({people:handles.map(handle=>({handle,display_name:null,avatar_url:null}))})})});
 f.type('read');f.submit();await settle();
 const results=f.render().props.children[2].props.children[0];
 const buttons=results.map(row=>find(row,'button'));
 const labels=buttons.map(button=>button.props['aria-label']);
 assert.equal(new Set(labels).size,handles.length);
 for(const [index,button] of buttons.entries()){
  assert.ok(labels[index].includes('@'+handles[index]));
  assert.ok(labels[index].includes(button.props.children));
 }
});
for(const [name,value]of[['BMP','田'.repeat(80)],['supplementary','𠮷'.repeat(80)],['mixed','𠮷'.repeat(40)+'田'.repeat(40)]])test(`actual submit accepts80 ${name} code points unchanged and rejects81 before fetch`,async()=>{
 const f=fixture();assert.equal(f.input().props.maxLength,160);f.type(value);f.submit();assert.equal(f.calls.length,1);assert.equal(new URL(f.calls[0].url,'https://fixture.invalid').searchParams.get('handle'),value);await settle();
 f.type(value+'A');f.submit();assert.equal(f.calls.length,1);assert.equal(f.input().props.value,value+'A');assert.match(f.hint().props.children,/80/);assert.equal(f.hint().props.role,'alert');
});
for(const locale of ['en','ja'])test(`initial overlong ${locale} query shows localized limit without fetch and recovers`,async()=>{
 const f=fixture({initialQuery:'A'.repeat(81),locale});assert.equal(f.calls.length,0);assert.match(f.hint().props.children,/80/);assert.match(f.hint().props.children,locale==='ja'?/文字以内/:/characters/);
 assert.equal(f.input().props['aria-describedby'],'people-search-hint');f.type('田中');f.submit();assert.equal(f.calls.length,1);await settle();assert.equal(f.hint().props.children,JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')).social.notFound);assert.notEqual(f.hint().props.role,'alert');
});
for(const action of ['invalid','clear','empty'])test(`${action} input invalidates an older response and keeps current state`,async()=>{
 let resolve;const f=fixture({fetchImpl:()=>new Promise(r=>{resolve=r;})});f.type('old');f.submit();const old=f.calls[0];
 if(action==='invalid')f.type('A'.repeat(81));else if(action==='clear')f.clear();else{f.type('   ');f.submit();}
 assert.equal(old.init.signal.aborted,true);resolve({ok:true,json:async()=>({people:[{handle:'STALE',display_name:'Stale',avatar_url:null}]})});await settle();
 assert.equal(f.calls.length,1);assert.equal(JSON.stringify(f.render()).includes('STALE'),false);
 if(action==='invalid')assert.match(f.hint().props.children,/80/);else assert.equal(f.hint(),null);
});
test('a superseded request rejection cannot overwrite a newer valid search',async()=>{
 let reject;let index=0;const f=fixture({fetchImpl:()=>++index===1?new Promise((_,r)=>{reject=r;}):Promise.resolve({ok:true,json:async()=>({people:[]})})});
 f.type('old');f.submit();f.type('new');f.submit();reject(Error('old failed'));await settle();assert.equal(f.calls.length,2);assert.notEqual(f.hint().props.role,'alert');
});
test('shared API query boundary rejects overlong/invalid input without widening signup handles',()=>{
 assert.equal(socialSearchQuery('  '+'🍚'.repeat(80)+'  '),'🍚'.repeat(80));
 for(const value of ['🍚'.repeat(81),'a'.repeat(81),'',' ','name\0',null])assert.equal(socialSearchQuery(value),null);
});
async function navigationQuery(q){
 const file='../src/app/(tabs)/search/page.tsx',output=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,exports={};
 const db={auth:{getUser:async()=>({data:{user:{id:'synthetic-owner'}}})},from(name){assert.equal(name,'profiles');return{select(columns){assert.equal(columns,'handle');return{eq(key,id){assert.equal(key,'id');assert.equal(id,'synthetic-owner');return{single:async()=>({data:{handle:'owner'},error:null})};}};}};},rpc:async name=>{assert.equal(name,'social_connections');return{data:[],error:null};}};
 const jsx=(type,props)=>({type,props});
 vm.runInNewContext(output,{exports,require(name){
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='react')return{Suspense:'suspense'};
  if(name==='next-intl/server')return{getTranslations:async()=>key=>key};if(name==='next/navigation')return{redirect:()=>{throw Error('unexpected redirect');}};
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};
  if(name==='next/link')return{default:'link'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  if(name==='@/components/social/PeopleSearch')return{default:'people-search'};
  if(name.startsWith('@/components/'))return{default:name};throw Error(name);
 }});
 return find(await exports.default({searchParams:Promise.resolve({tab:'people',q})}),'people-search').props.initialQuery;
}
test('actual server people entry preserves80 supplementary URL query through initial fetch',async()=>{
 const q='𠮷'.repeat(80),initialQuery=await navigationQuery(q);assert.equal(initialQuery,q);const f=fixture({initialQuery});assert.equal(f.calls.length,1);assert.equal(new URL(f.calls[0].url,'https://fixture.invalid').searchParams.get('handle'),q);await settle();
});
test('actual server people entry preserves81-point query for local refusal instead of searching a truncated identity',async()=>{
 const q='𠮷'.repeat(79)+'田A',initialQuery=await navigationQuery(q);assert.equal(initialQuery,q);const f=fixture({initialQuery,locale:'ja'});assert.equal(f.calls.length,0);assert.equal(f.input().props.value,q);assert.match(f.hint().props.children,/80.*文字/);
});
test('actual server people entry ignores ambiguous repeated query values without crashing or fetching',async()=>{
 const initialQuery=await navigationQuery(['first','second']);assert.equal(initialQuery,undefined);const f=fixture({initialQuery});assert.equal(f.calls.length,0);assert.equal(f.input().props.value,'');assert.equal(f.hint(),null);
});

test('PeopleSearch keeps input, clear and submit inactive until its own mount completes',async()=>{
 const f=fixture({initialQuery:'田中',autoMount:false});
 assert.equal(f.input().props.disabled,true);
 assert.equal(find(f.render(),'button').props.disabled,true);
 f.submit();assert.equal(f.calls.length,0,'pre-mount submit cannot dispatch');
 f.mount();assert.equal(f.input().props.disabled,true,'effect entry alone is not the mounted UI');
 f.flush();assert.equal(f.input().props.disabled,false);
 assert.equal(find(f.render(),'button').props.disabled,false);
 assert.equal(f.calls.length,1,'initial query dispatches after the local mount');
 await settle();f.type('Tan');f.submit();assert.equal(f.calls.length,2);await settle();
});
test('a previously mounted search cannot make a fresh mount interactive or dispatch after unmount',async()=>{
 const warm=fixture({initialQuery:'warm'});await settle();assert.equal(warm.input().props.disabled,false);
 const fresh=fixture({initialQuery:'fresh',autoMount:false});assert.equal(fresh.input().props.disabled,true);
 fresh.mount();fresh.unmount();fresh.flush();
 assert.equal(fresh.input().props.disabled,true);assert.equal(fresh.calls.length,0);
});

for(const handle of ['reader','@reader'])test(`drawn name query result retains raw handle alongside display name: ${handle}`,async()=>{
 const f=fixture({fetchImpl:async()=>({ok:true,json:async()=>({people:[{handle,display_name:'UNDRAWN NAME',avatar_url:null}]})})});
 f.type('UNDRAWN NAME');f.submit();await settle();
 const tree=f.render();
 const locate=(node,predicate)=>{if(!node||typeof node!=='object')return null;if(Array.isArray(node)){for(const child of node){const found=locate(child,predicate);if(found)return found;}return null;}return predicate(node)?node:locate(node.props?.children,predicate);};
 const stored=locate(tree,n=>n?.props?.['data-i18n-stored']==='handle');
 assert.equal(stored.props.children,handle);
 assert.equal(JSON.stringify(tree).includes('UNDRAWN NAME'),true,'query remains visible in the input');
 const row=locate(tree,n=>n?.props?.className==='flex min-h-[77px] items-center gap-3 border-b border-hairline');
 assert.equal(JSON.stringify(row).includes('UNDRAWN NAME'),true,'Round19 now draws the display name in search');
 assert.equal(locate(row,n=>n?.props?.['data-i18n-stored']==='display_name').props.children,'UNDRAWN NAME');
});
