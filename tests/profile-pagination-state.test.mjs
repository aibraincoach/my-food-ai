import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';
function grid(){
 const slots=[],effects=[],listeners=new Map(),requests=[];let index=0,observe,refreshes=0;
 const react={useRef(value){const i=index++;return slots[i]??(slots[i]={current:value});},useState(value){const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];},useCallback:fn=>fn,useEffect(fn,deps){const i=index++,old=slots[i];if(!old||deps.some((value,n)=>value!==old.deps[n])){old?.cleanup?.();slots[i]={deps};effects.push(()=>slots[i].cleanup=fn());}}};
 const exports={},code=ts.transpileModule(readFileSync(new URL('../src/components/ProfileGrid.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortController,Set,fetch:(url,options)=>new Promise(resolve=>requests.push({url,options,resolve})),window:{addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)},IntersectionObserver:class{constructor(fn){observe=fn;}observe(){}disconnect(){}},require(name){if(name==='@/lib/posts/collection-cursor')return{encodeCollectionCursor:cursor=>Buffer.from(JSON.stringify(cursor)).toString('base64url')};if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++;}})};if(name==='react')return react;if(name==='next-intl')return{useTranslations:()=>key=>key};if(name==='./MealGrid')return{default:'tiles'};if(name==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};throw Error(name);}});
 return{requests,get refreshes(){return refreshes;},event:(name,detail={})=>listeners.get(name)?.({detail}),async reply(request,body,ok=true){request.resolve({ok,json:async()=>body});await new Promise(resolve=>setImmediate(resolve));},async page(rows,next){requests.at(-1).resolve({ok:true,json:async()=>({posts:rows,next})});await new Promise(resolve=>setImmediate(resolve));},render(initialPage){index=0;const node=exports.ProfileGrid({initialPage});const children=node.props.children;if(children?.props.ref)children.props.ref.current={};for(const run of effects.splice(0))run();return node;},intersect(){observe([{isIntersecting:true}]);}};
}
test('ordinary modal SSR keeps loaded pages; mutation resets pages and rejects an older in-flight response',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2'}],'cursor2');let node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);
 const modal={...first,posts:[...first.posts]};node=p.render(modal);node=p.render(modal);assert.equal(node.props.posts.length,2,'opening modal does not throw away a page');
 p.intersect();const old=p.requests.at(-1);p.event('post-deleted');assert.equal(old.options.signal.aborted,true,'abort at mutation, before SSR response');const refreshed={...first,posts:[...first.posts]};p.render(refreshed);node=p.render(refreshed);assert.equal(node.props.posts.length,1);assert.equal(old.options.signal.aborted,true);
 old.resolve({ok:true,json:async()=>({posts:[{id:'stale'}],next:null})});await new Promise(resolve=>setImmediate(resolve));node=p.render(refreshed);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1']);
});

test('a background progress event without an SSR refresh cannot freeze Profile paging',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};p.render(first);p.event('post-readiness');p.render(first);p.intersect();assert.equal(p.requests.length,1,'next page is still requested after the event');await p.page([{id:'2'}],null);const node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);
});

test('readiness patches a first-page tile without losing later pages or their cursor',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'processing'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',status:'ready'}],'cursor2');p.render(first);
 p.event('post-readiness');const refreshed={posts:[{id:'1',status:'ready'}],next:'cursor1'};
 p.render(refreshed);const node=p.render(refreshed);
 assert.deepEqual(Array.from(node.props.posts,post=>[post.id,post.status]),[['1','ready'],['2','ready']]);
 p.intersect();assert.equal(p.requests.at(-1).url,'/api/profile/posts?cursor=cursor2','continue from the loaded tail, not the first-page cursor');
});

test('a structural mutation remains authoritative when readiness arrives before its SSR refresh',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};p.render(first);p.intersect();await p.page([{id:'2'}],null);p.render(first);
 p.event('post-deleted');p.event('post-readiness');const refreshed={posts:[{id:'3'}],next:null};p.render(refreshed);
 assert.deepEqual(Array.from(p.render(refreshed).props.posts,post=>post.id),['3']);
});

async function serverGrid(initialPage,displayName=null,userId='owner'){
 const component='profile-grid',jsx=(type,props,key)=>({type,props,key}),exports={};
 const defaults=new Set(['@/components/social/MealStatistics','@/components/social/SocialSettings','@/components/social/NotificationBell','@/components/support/FreezeReport','@/components/i18n/LanguageSetting','@/components/i18n/StrictIntlProvider','@/components/PostOpenFrame','next/link','@/components/SavedMealsButton','./IdentifyProviderSwitch','./CameraModeSwitch','@/components/DesktopWorkspace','@/components/PostDetail','@/components/ConnectAgentRow','@/components/ProfileIdentity']);
 const db={auth:{getClaims:async()=>({data:{claims:{sub:userId,is_anonymous:false}},error:null})},async rpc(name){if(name==='social_counts')return{data:[{meals:42,followers:0,following:0}],error:null};if(name==='social_connections')return{data:[],error:null};if(name==='joined_uid')return{data:userId,error:null};throw Error(name);},from(table){assert.equal(table,'profiles');return{select(){return this;},eq(){return this;},async single(){return{data:{handle:'owner',display_name:displayName},error:null};},async maybeSingle(){return{data:null,error:null};}};}};
 const deps={
  'react':{Suspense:'suspense'},'react/jsx-runtime':{jsx,jsxs:jsx},
  'next-intl/server':{getLocale:async()=>'en',getTimeZone:async()=>'UTC',getMessages:async()=>({language:{},support:{},postMenu:{}}),getTranslations:async()=>key=>key},
  '@/lib/auth/verified-user':{verifiedUserId:async()=>userId},'@/lib/meta/open-weights':{openWeightsConfigured:()=>false},
  'next/server':{connection:async()=>{}},'next/navigation':{redirect(){throw Error('unexpected redirect');}},
  '@/components/ProfileGrid':{ProfileGrid:component},'@/components/SignOutButton':{SignOutButton:'signout'},
  '@/lib/posts/grid':{getProfileGrid:async()=>initialPage,getProfileGridCount:async()=>37,gridPageKey:page=>JSON.stringify(page)},'@/lib/supabase/server':{createClient:async()=>db}
 };
 const code=ts.transpileModule(readFileSync(new URL('../src/app/(tabs)/profile/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require(name){if(defaults.has(name))return{default:name};assert.ok(name in deps,name);return deps[name];}});
 const tree=await exports.default({searchParams:Promise.resolve({})}),matches=[],settings=[],mains=[],identities=[];let gridInsideIdentity=false,settingsSection;
 const visit=(node,insideIdentity=false)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(child=>visit(child,insideIdentity));return;}if(node.type===component){matches.push(node);gridInsideIdentity=insideIdentity;}if(node.type==='@/components/ProfileIdentity')identities.push(node);if(node.type==='@/components/social/SocialSettings')settings.push(node);if(node.type==='main')mains.push(node);if(node.type==='section'&&node.props.id==='profile-settings')settingsSection=node;visit(node.props?.children,insideIdentity||node.type==='@/components/ProfileIdentity');};visit(tree);
 assert.equal(matches.length,1);assert.equal(settings.length,1);assert.equal(identities.length,1);return{...matches[0],settings:settings[0],main:mains[0],identity:identities[0],gridInsideIdentity,settingsSection};
}

test('the server page retains the same ProfileGrid identity when a first-page tile becomes ready',async()=>{
 const before=await serverGrid({posts:[{id:'1',status:'processing'}],next:'cursor1'}),after=await serverGrid({posts:[{id:'1',status:'ready'}],next:'cursor1'});
 assert.equal(before.type,after.type);assert.equal(before.key,after.key,'readiness must not remount and discard the loaded collection or scroll anchor');
});


test('an SSR readiness refresh without a matching event updates the tile and retains later pages',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'processing'}],next:'cursor1'};p.render(first);p.intersect();await p.page([{id:'2',status:'ready'}],'cursor2');p.render(first);
 const refreshed={posts:[{id:'1',status:'ready'}],next:'cursor1'};p.render(refreshed);
 const node=p.render(refreshed);assert.deepEqual(Array.from(node.props.posts,post=>[post.id,post.status]),[['1','ready'],['2','ready']]);
 p.intersect();assert.equal(p.requests.at(-1).url,'/api/profile/posts?cursor=cursor2');
});


test('a readiness change discards its older in-flight page and allows a fresh page',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'processing'}],next:'cursor1'};p.render(first);p.intersect();const pending=p.requests.at(-1);
 p.event('post-readiness');assert.equal(pending.options.signal.aborted,true);
 const refreshed={posts:[{id:'1',status:'ready'}],next:'cursor1'};p.render(refreshed);p.render(refreshed);
 await p.reply(pending,{posts:[{id:'stale'}],next:'stale-cursor'});assert.deepEqual(Array.from(p.render(refreshed).props.posts,post=>post.id),['1']);
 p.intersect();await p.page([{id:'2',status:'ready'}],'cursor2');
 assert.deepEqual(Array.from(p.render(refreshed).props.posts,post=>[post.id,post.status]),[['1','ready'],['2','ready']]);
});

test('deep caption and same-position time edits keep every loaded page and tail cursor',async()=>{
 const p=grid(),first={posts:[{id:'1',eaten_at:'2026-12-03T12:00:00Z'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',caption:'old',eaten_at:'2026-12-02T12:00:00Z'},{id:'3',eaten_at:'2026-12-01T12:00:00Z'}],'cursor3');p.render(first);
 p.event('post-updated',{id:'2',patch:{caption:'new'}});p.render(first);
 p.event('post-updated',{id:'2',patch:{eaten_at:'2026-12-02T13:00:00Z'}});p.render(first);
 const refreshed={...first,posts:[...first.posts]};p.render(refreshed);const node=p.render(refreshed);
 assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2','3']);assert.equal(node.props.posts[1].caption,'new');assert.equal(node.props.posts[1].eaten_at,'2026-12-02T13:00:00Z');
 p.intersect();assert.match(p.requests.at(-1).url,/cursor=cursor3$/);
});

test('an actual time reorder still invalidates the collection',async()=>{
 const p=grid(),first={posts:[{id:'1',eaten_at:'2026-12-03T12:00:00Z'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',eaten_at:'2026-12-02T12:00:00Z'}],null);p.render(first);
 p.event('post-updated',{id:'2',patch:{eaten_at:'2026-12-04T12:00:00Z'}});
 const refreshed={posts:[{id:'2',eaten_at:'2026-12-04T12:00:00Z'}],next:'new'};p.render(refreshed);
 assert.deepEqual(Array.from(p.render(refreshed).props.posts,post=>post.id),['2']);
});

test('a deep readiness row is enriched into a full tile without replacing the cursor or other rows',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',status:'processing',items:[]}],'cursor2');p.render(first);
 p.event('post-readiness',{id:'2',row:{id:'2',status:'ready',private_unrelated:'not a DTO'}});
 const request=p.requests.at(-1);assert.equal(request.url,'/api/profile/posts?post_id=2');
 assert.equal(p.render(first).props.posts[1].status,'processing','do not render a raw ready row without nutrition');
 await p.reply(request,{post:{id:'2',status:'ready',items:[{name:'enriched'}],calories:123,photoUrl:null,isDrink:false}});
 const node=p.render(first);assert.equal(node.props.posts[1].items[0].name,'enriched');assert.equal(node.props.posts[1].calories,123);assert.equal(node.props.posts[1].private_unrelated,undefined);
 p.intersect();assert.match(p.requests.at(-1).url,/cursor=cursor2$/);
});

test('a later edit and a structural invalidation each defeat an older tile reply',async()=>{
 const p=grid(),first={posts:[{id:'1',caption:'old'}],next:'cursor1'};p.render(first);
 p.event('post-readiness',{id:'1',row:{status:'ready'}});const old=p.requests.at(-1);
 p.event('post-updated',{id:'1',patch:{caption:'new'}});await p.reply(old,{post:{id:'1',caption:'stale'}});
 assert.equal(p.render(first).props.posts[0].caption,'new');
 p.event('post-readiness',{id:'1',row:{status:'ready'}});const stale=p.requests.at(-1);p.event('post-deleted');
 const refreshed={posts:[],next:null};p.render(refreshed);await p.reply(stale,{post:{id:'1',caption:'resurrected'}});
 assert.equal(p.render(refreshed).props.posts.length,0);
});

test('an unavailable or absent enriched tile does not blank an existing deep tile',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'processing'}],next:null};p.render(first);
 for(const [body,ok]of [[{},false],[{post:null},true]]){p.event('post-readiness',{id:'1',row:{status:'ready'}});await p.reply(p.requests.at(-1),body,ok);assert.equal(p.render(first).props.posts[0].status,'processing');}
});

test('a newer tail edit retains its frontier but discards the pre-edit page',async()=>{
 const p=grid(),first={posts:[{id:'1',eaten_at:'2026-12-03T12:00:00Z'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',eaten_at:'2026-12-02T12:00:00Z'}],'old-tail');p.render(first);p.intersect();const pending=p.requests.at(-1);
 p.event('post-updated',{id:'2',patch:{eaten_at:'2026-12-02T13:00:00Z'}});assert.equal(pending.options.signal.aborted,true);
 await p.reply(pending,{posts:[{id:'stale'}],next:'wrong-tail'});let node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);
 p.intersect();assert.equal(p.requests.at(-1).url,'/api/profile/posts?cursor=old-tail');await p.page([{id:'3',eaten_at:'2026-12-01T12:00:00Z'}],'next-tail');
 node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2','3']);assert.equal(node.props.posts[1].eaten_at,'2026-12-02T13:00:00Z');
});

test('an older tail edit refreshes the traversal so unseen meals are not skipped',async()=>{
 const p=grid(),first={posts:[{id:'A',eaten_at:'2026-12-03T12:00:00Z'}],next:'after-A'};
 p.render(first);p.intersect();await p.page([{id:'B',eaten_at:'2026-12-02T12:00:00Z'}],'after-old-B');p.render(first);p.intersect();const stale=p.requests.at(-1);
 p.event('post-updated',{id:'B',patch:{eaten_at:'2026-11-30T12:00:00Z'}});assert.equal(stale.options.signal.aborted,true);
 const refreshed={posts:[{id:'A',eaten_at:'2026-12-03T12:00:00Z'}],next:'after-A'};p.render(refreshed);p.render(refreshed);
 p.intersect();assert.equal(p.requests.at(-1).url,'/api/profile/posts?cursor=after-A');
 await p.page([{id:'C',eaten_at:'2026-12-01T12:00:00Z'},{id:'B',eaten_at:'2026-11-30T12:00:00Z'}],null);
 await p.reply(stale,{posts:[{id:'old-boundary-reply'}],next:null});
 const node=p.render(refreshed);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['A','C','B']);assert.equal(node.props.complete,true);
 assert.ok(node.props.posts.every((post,index,rows)=>index===0||Date.parse(rows[index-1].eaten_at)>=Date.parse(post.eaten_at)));
});

test('time edits detect neighbour crossing even within the same millisecond',async()=>{
 const p=grid(),first={posts:[{id:'1',eaten_at:'2026-12-03T12:00:00.123500Z'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2',eaten_at:'2026-12-03T12:00:00.123400Z'}],null);p.render(first);
 p.event('post-updated',{id:'2',patch:{eaten_at:'2026-12-03T12:00:00.123600Z'}});
 const refreshed={posts:[{id:'2',eaten_at:'2026-12-03T12:00:00.123600Z'}],next:null};p.render(refreshed);assert.equal(p.render(refreshed).props.posts.length,1);
});

test('a tile response after a page response before rerender retains both updates',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'processing'}],next:'cursor1'};p.render(first);
 p.event('post-readiness',{id:'1',row:{status:'ready'}});const tile=p.requests.at(-1);p.intersect();const page=p.requests.at(-1);
 await p.reply(page,{posts:[{id:'2',status:'ready'}],next:'cursor2'});
 await p.reply(tile,{post:{id:'1',status:'ready',items:[{name:'complete'}]}});
 const node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);assert.equal(node.props.posts[0].items[0].name,'complete');
});

test('id-only mutation receives its emitter-owned SSR seed and does not leave readiness or paging dirty',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'ready'}],next:'first-cursor'};p.render(first);p.intersect();await p.page([{id:'2',status:'processing'}],'loaded-tail');p.render(first);
 p.event('post-updated',{id:'1'});assert.equal(p.refreshes,0,'Profile subscriber does not duplicate its emitter router refresh');
 const refreshed={posts:[{id:'1',status:'processing'}],next:'fresh-cursor'};p.render(refreshed);p.render(refreshed);
 p.event('post-readiness',{id:'1',row:{id:'1',status:'ready'}});const tile=p.requests.at(-1);assert.equal(tile.url,'/api/profile/posts?post_id=1','mutation dirty was cleared by owned SSR refresh');
 await p.reply(tile,{post:{id:'1',status:'ready',items:[{name:'enriched'}]}});const node=p.render(refreshed);assert.equal(node.props.posts[0].status,'ready');assert.equal(node.props.posts.length,1,'structural invalidation may reset the loaded collection');
 p.intersect();assert.equal(p.requests.at(-1).url,'/api/profile/posts?cursor=fresh-cursor');assert.equal(p.refreshes,0);
});

test('drawn Profile renders identity then one paged grid then existing settings, with full owner count independent from page and ready counts',async()=>{
 const page={posts:[{id:'first'}],next:'more'},rendered=await serverGrid(page);
 assert.equal(rendered.props.initialPage,page);assert.equal(rendered.settings.props.mealCount,37);
 const siblings=rendered.main.props.children,identityIndex=siblings.indexOf(rendered.identity),gridIndex=siblings.findIndex(n=>n?.type==='profile-grid'),settingsIndex=siblings.indexOf(rendered.settingsSection);assert.ok(identityIndex>=0&&gridIndex>identityIndex&&settingsIndex>gridIndex,'Round19 keeps prompt/edit and grid contiguous, with existing settings below');assert.ok(rendered.settingsSection.props.children.includes(rendered.settings));
 assert.equal(siblings.filter(n=>n?.type==='profile-grid').length,1);
});


for(const [event,detail]of [['post-created',{}],['post-deleted',{}],['post-updated',{id:'1'}],['post-updated',{id:'1',patch:{caption:'new'}}],['post-readiness',{}]])test(event+' change mid-fetch rejects the old cursor response',async()=>{
 const p=grid(),first={posts:[{id:'1',caption:'old'}],next:'old-cursor'};p.render(first);p.intersect();const old=p.requests.at(-1);
 p.event(event,detail);assert.equal(old.options.signal.aborted,true);
 await p.reply(old,{posts:[{id:'stale'}],next:'stale-cursor'});const node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1']);
 if(event==='post-created'||event==='post-deleted'||event==='post-updated'&&!detail.patch){
  const before=p.requests.length;p.intersect();assert.equal(p.requests.length,before,'no old-cursor request may start while structural SSR is pending');
  const fresh={posts:[{id:'fresh'}],next:'fresh-cursor'};p.render(fresh);p.intersect();assert.match(p.requests.at(-1).url,/cursor=fresh-cursor$/);
 }
});


test('discarding a page on an SSR seed change does not strand a valid deep tile refresh',async()=>{
 const p=grid(),first={posts:[{id:'1',status:'ready'}],next:'first-cursor'};p.render(first);p.intersect();await p.page([{id:'2',status:'processing'}],'tail');p.render(first);
 p.event('post-readiness',{id:'2',row:{status:'ready'}});const tile=p.requests.at(-1);p.intersect();const oldPage=p.requests.at(-1);
 const seed={...first,posts:[...first.posts]};p.render(seed);p.render(seed);assert.equal(oldPage.options.signal.aborted,true);
 await p.reply(tile,{post:{id:'2',status:'ready',items:[{name:'complete'}]}});await p.reply(oldPage,{posts:[{id:'stale'}],next:null});
 const node=p.render(seed);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);assert.equal(node.props.posts[1].items[0].name,'complete');
});

test('saving a drawn profile name preserves same-account identity, loaded grid and settings identities',async()=>{
 const first={posts:[{id:'1',status:'ready'}],next:'cursor1'};
 const before=await serverGrid(first),after=await serverGrid(first,'Rajesh Taneja');
 assert.equal(before.identity.props.initialName,null);assert.equal(after.identity.props.initialName,'Rajesh Taneja');assert.equal(after.identity.props.handle,'owner');assert.equal(before.identity.key,after.identity.key,'same-account name refresh must preserve the open editor and draft');
 assert.equal(before.gridInsideIdentity,false);assert.equal(after.gridInsideIdentity,false,'a name change must not remount the grid through its keyed parent');assert.equal(before.type,after.type);assert.equal(before.key,after.key);assert.equal(before.settings.type,after.settings.type);assert.equal(before.settings.key,after.settings.key);
});


test('switching the verified account changes the profile identity key',async()=>{
 const first={posts:[{id:'1',status:'ready'}],next:'cursor1'};
 const before=await serverGrid(first,'Same name','first-account'),after=await serverGrid(first,'Same name','second-account');
 assert.equal(before.identity.type,after.identity.type);assert.equal(before.identity.props.initialName,after.identity.props.initialName);assert.notEqual(before.identity.key,after.identity.key,'different accounts must not share editor state');
});
