import * as zoneRules from '../src/lib/time/zone-rules.ts';
import {tabReturnModule} from './fixtures/tab-return-module.mjs';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {refreshAfterReadinessSeed,refreshAfterReady,staleView} from '../src/lib/posts/readiness-refresh.ts';
test('Home settles an already-ready tracked meal when its first subscription connects, without another event or timer',async()=>{
 let effect,subscribed,status='processing',reads=0;const events=new EventTarget(),settled=[];
 events.addEventListener('post-ready',e=>settled.push(e.detail.id));
 const document=Object.assign(new EventTarget(),{visibilityState:'visible',readyState:'complete',querySelector:s=>s==='[data-home-feed]'?{}:null});
 const channel={on(){return this;},subscribe(fn){subscribed=fn;return this;}};
 const db={auth:{getSession:async()=>({data:{session:{user:{id:'owner'}}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},channel:()=>channel,removeChannel(){},from(){let ids=false,selection;const q={select(s){selection=s;return q;},eq(){return q;},is(){return q;},in(column){ids=column==='id';return q;},order(){return q;},limit(){return q;},then(fn){if(ids)reads++;const data=ids?[{id:'meal',status}]:selection==='id'?(status==='processing'?[{id:'meal'}]:[]):[{id:'meal',status}];return Promise.resolve({data,error:null}).then(fn);}};return q;}};
 const exports={},code=ts.transpileModule(readFileSync(new URL('../src/components/PostReadinessListener.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,Event,CustomEvent,window:events,document,location:{pathname:'/'},Date,setTimeout:()=>1,clearTimeout(){},require(name){if(name==='@/lib/time/zone-rules')return zoneRules;if(name==='@/lib/client/tab-return')return tabReturnModule(events,document);if(name==='next-intl')return englishIntl;if(name==='next-intl/server')return englishIntlServer;if(name==='@/i18n/format')return readingFormat;if(name==='react')return{useEffect:fn=>effect=fn,useState:v=>[v,()=>{}]};if(name==='react/jsx-runtime')return{jsx:()=>null};if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};if(name==='@/lib/supabase/client')return{createClient:()=>db};if(name==='@/lib/posts/readiness-refresh')return{refreshAfterReadinessSeed,refreshAfterReady,staleView};throw Error(name);}});
 exports.default();const cleanup=effect(),flush=()=>new Promise(r=>setImmediate(r));try{await flush();assert.equal(reads,0);status='ready';subscribed('SUBSCRIBED');await flush();assert.deepEqual(settled,['meal']);assert.equal(reads,1,'one exact-ID reconciliation');subscribed('SUBSCRIBED');await flush();assert.equal(reads,1,'duplicate subscribe adds no read');}finally{cleanup();}
});

// One listener with two people, a switchable read result and every channel it opens.
function listener(){
 let effect,auth,ok=true;const events=new EventTarget(),failed=[],channels=[];
 const document=Object.assign(new EventTarget(),{visibilityState:'visible',readyState:'complete',querySelector:s=>s==='[data-home-feed]'?{}:null});
 const db={auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:fn=>{auth=fn;return{data:{subscription:{unsubscribe(){}}}};}},
  channel:name=>{const channel={name,open:true,on(_k,_f,receive){channel.receive=receive;return channel;},subscribe(status){channel.status=status;return channel;}};channels.push(channel);return channel;},
  removeChannel(channel){channel.open=false;},
  from(){const q={select:()=>q,eq:()=>q,is:()=>q,in:()=>q,order:()=>q,limit:()=>q,then:fn=>Promise.resolve(ok?{data:[],error:null}:{data:null,error:{}}).then(fn)};return q;}};
 const exports={},code=ts.transpileModule(readFileSync(new URL('../src/components/PostReadinessListener.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,Event,CustomEvent,window:events,document,location:{pathname:'/'},Date,setTimeout:()=>1,clearTimeout(){},require(name){if(name==='@/lib/time/zone-rules')return zoneRules;if(name==='@/lib/client/tab-return')return tabReturnModule(events,document);if(name==='next-intl')return englishIntl;if(name==='next-intl/server')return englishIntlServer;if(name==='@/i18n/format')return readingFormat;if(name==='react')return{useEffect:fn=>effect=fn,useState:v=>[v,next=>{failed.push(next);}]};if(name==='react/jsx-runtime')return{jsx:()=>null};if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};if(name==='@/lib/supabase/client')return{createClient:()=>db};if(name==='@/lib/posts/readiness-refresh')return{refreshAfterReadinessSeed,refreshAfterReady,staleView};throw Error(name);}});
 exports.default();const cleanup=effect();
 return{events,failed,channels,cleanup,document,signIn:id=>auth('SIGNED_IN',{user:{id}}),reads:value=>{ok=value;},flush:async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));}};
}
test('#1949 a live update without a row, as for a deleted meal, is ignored',async()=>{
 const page=listener(),seen=[];page.events.addEventListener('post-readiness',event=>seen.push(event.detail.id));
 try{page.signIn('A');await page.flush();const [channel]=page.channels;
  for(const row of [null,undefined,'gone',{}])assert.doesNotThrow(()=>channel.receive({new:row}));
  assert.deepEqual(seen,[]);channel.receive({new:{id:'meal',status:'ready'}});assert.deepEqual(seen,['meal']);
 }finally{page.cleanup();}
});
test('#1949 switching accounts opens a channel of its own and only that one is heard',async()=>{
 const page=listener(),seen=[];page.events.addEventListener('post-readiness',event=>seen.push(event.detail.id));
 try{page.signIn('A');await page.flush();page.signIn('B');await page.flush();const [a,b]=page.channels;
  assert.notEqual(a.name,b.name);assert.equal(a.open,false);assert.equal(b.open,true);
  a.receive({new:{id:'a-meal',status:'ready'}});b.receive({new:{id:'b-meal',status:'ready'}});assert.deepEqual(seen,['b-meal']);
 }finally{page.cleanup();}
});
test('#1949 a good read on coming back clears the reconnect message, a failed one leaves it',async()=>{
 const page=listener();const back=async()=>{page.document.visibilityState='hidden';page.document.dispatchEvent(new Event('visibilitychange'));page.document.visibilityState='visible';page.document.dispatchEvent(new Event('visibilitychange'));page.events.dispatchEvent(new Event('focus'));await page.flush();};
 try{page.signIn('A');await page.flush();const [channel]=page.channels;
  channel.status('SUBSCRIBED');await page.flush();page.reads(false);channel.status('CLOSED');channel.status('SUBSCRIBED');await page.flush();assert.equal(page.failed.at(-1),true,'the message shows');
  await back();assert.equal(page.failed.at(-1),true,'a failed read keeps it');
  page.reads(true);await back();assert.equal(page.failed.at(-1),false,'a good read clears it');
 }finally{page.cleanup();}
});
test('#1949 the same person signing in again gets a new channel; late events of the old one change nothing',async()=>{
 const page=listener(),seen=[];page.events.addEventListener('post-readiness',event=>seen.push(event.detail.id));
 try{page.signIn('A');await page.flush();page.signIn('B');await page.flush();page.signIn('A');await page.flush();
  const [old,,now]=page.channels;assert.notEqual(old.name,now.name);
  old.receive({new:{id:'late',status:'ready'}});assert.deepEqual(seen,[]);now.receive({new:{id:'meal',status:'ready'}});assert.deepEqual(seen,['meal']);
  // The old one closing late is not a lost connection of the new one.
  now.status('SUBSCRIBED');await page.flush();page.reads(false);const before=page.failed.length;old.status('CLOSED');now.status('SUBSCRIBED');await page.flush();assert.equal(page.failed.slice(before).includes(true),false);
 }finally{page.cleanup();}
});
test('#1949 a second person gets their own reconnect read, however recent the first one was',async()=>{
 const page=listener();
 try{for(const id of ['A','B']){page.signIn(id);await page.flush();const channel=page.channels.at(-1);channel.status('SUBSCRIBED');await page.flush();page.reads(false);
   const before=page.failed.length;channel.status('CLOSED');channel.status('SUBSCRIBED');await page.flush();assert.ok(page.failed.slice(before).includes(true),id);page.reads(true);}
 }finally{page.cleanup();}
});
