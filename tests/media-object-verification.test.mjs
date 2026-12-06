import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyMediaObjectPair} from '../src/lib/media/store/verify-pair.ts';
const intent={owner:'alice',path:'alice/post/generation_0.jpg',revision:'generation',bytes:5,sha256:createHash('sha256').update('photo').digest('hex')};
const signal=()=>new AbortController().signal;
function store(body,events,name){return{principal:{kind:'user',userId:'alice'},async get(path,options){events.push(name);assert.equal(path,intent.path);assert.equal(options.maxBytes,5);return {data:new Response(body),error:null};}};}

test('verification hashes both complete objects sequentially and binds the intent revision',async()=>{
 const events=[],result=await verifyMediaObjectPair(store('photo',events,'primary'),store('photo',events,'mirror'),intent,signal());
 assert.equal(result.error,null);assert.deepEqual(events,['primary','mirror']);assert.deepEqual(result.data,{...intent,readBytes:10});
});
test('a different or truncated primary refuses verification before touching the mirror',async()=>{
 for(const bytes of ['other','phot','photos']){const events=[],result=await verifyMediaObjectPair(store(bytes,events,'primary'),store('photo',events,'mirror'),intent,signal());assert.equal(result.error.kind,'failed');assert.deepEqual(events,['primary']);assert.match(result.error.message,/primary/);}
});
test('a missing or unequal mirror cannot produce a verification receipt',async()=>{
 for(const mirror of [{principal:{kind:'service'},get:async()=>({data:null,error:{kind:'missing'}})},store('other',[],'mirror')]){
  const result=await verifyMediaObjectPair(store('photo',[],'primary'),mirror,intent,signal());assert.equal(result.data,null);assert.ok(result.error);assert.match(result.error.message,/mirror/);
 }
});
test('cross-owner or invalid intent fields never touch either backend',async()=>{
 const never={principal:{kind:'user',userId:'bob'},get(){assert.fail('invalid intent reached backend');}};
 for(const changed of [{path:'bob/post/generation_0.jpg'},{bytes:0},{bytes:20*1024*1024+1},{sha256:'wrong'},{revision:''}])assert.equal((await verifyMediaObjectPair(never,never,{...intent,...changed},signal())).error.kind,'failed');
});
test('abort during a pending stream cancels it and cannot verify or start the mirror',async()=>{
 let cancelled=false,started;const ready=new Promise(r=>{started=r;}),controller=new AbortController(),events=[];
 const primary={principal:{kind:'service'},async get(){return{data:new Response(new ReadableStream({pull(){started();return new Promise(()=>{});},cancel(){cancelled=true;}})),error:null};}};
 const pending=verifyMediaObjectPair(primary,store('photo',events,'mirror'),intent,controller.signal);await ready;controller.abort(Error('cancelled'));
 assert.equal((await pending).error.kind,'failed');assert.equal(cancelled,true);assert.deepEqual(events,[]);
});
test('backend exceptions and an already aborted request fail visibly',async()=>{
 const broken={principal:{kind:'service'},get(){throw Error('offline');}};
 assert.equal((await verifyMediaObjectPair(broken,broken,intent,signal())).error.kind,'failed');
 const controller=new AbortController();controller.abort();assert.equal((await verifyMediaObjectPair(broken,broken,intent,controller.signal)).error.kind,'failed');
});
