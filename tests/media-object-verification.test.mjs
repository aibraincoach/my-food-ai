import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyMediaObject} from '../src/lib/media/store/verify-object.ts';
const expected={owner:'alice',path:'alice/post/0.jpg',bytes:5,sha256:createHash('sha256').update('photo').digest('hex')};
const signal=()=>new AbortController().signal;
function store(body,events){return{principal:{kind:'user',userId:'alice'},async get(path,options){events.push(path);assert.equal(path,expected.path);assert.equal(options.maxBytes,20*1024*1024);return {data:new Response(body),error:null};}};}

test('verification hashes the complete stored object against server bytes',async()=>{
 const events=[],result=await verifyMediaObject(store('photo',events),expected,'primary',signal());
 assert.equal(result.error,null);assert.deepEqual(events,[expected.path]);assert.deepEqual(result.data,{...expected,readBytes:5});
});
test('different, truncated or oversized bytes refuse verification',async()=>{
 for(const bytes of ['other','phot','photos']){const result=await verifyMediaObject(store(bytes,[]),expected,'primary',signal());assert.equal(result.error.kind,'failed');assert.match(result.error.message,/primary/);}
});
test('a missing or unequal mirror retains the failed side in its error',async()=>{
 for(const mirror of [{principal:{kind:'service'},get:async()=>({data:null,error:{kind:'missing'}})},store('other',[])]){
  const result=await verifyMediaObject(mirror,expected,'mirror',signal());assert.equal(result.data,null);assert.ok(result.error);assert.match(result.error.message,/mirror/);
 }
});
test('foreign or invalid expectation fields never touch the backend',async()=>{
 const never={principal:{kind:'user',userId:'bob'},get(){assert.fail('invalid expectation reached backend');}};
 for(const changed of [{path:'bob/post/0.jpg'},{bytes:0},{bytes:20*1024*1024+1},{sha256:'wrong'},{owner:''}])assert.equal((await verifyMediaObject(never,{...expected,...changed},'primary',signal())).error.kind,'failed');
});
test('abort during a pending stream cancels it and cannot produce verification',async()=>{
 let cancelled=false,started;const ready=new Promise(r=>{started=r;}),controller=new AbortController();
 const primary={principal:{kind:'service'},async get(){return{data:new Response(new ReadableStream({pull(){started();return new Promise(()=>{});},cancel(){cancelled=true;}})),error:null};}};
 const pending=verifyMediaObject(primary,expected,'primary',controller.signal);await ready;controller.abort(Error('cancelled'));
 assert.equal((await pending).error.kind,'failed');assert.equal(cancelled,true);
});
test('backend exceptions and an already aborted request fail visibly',async()=>{
 const broken={principal:{kind:'service'},get(){throw Error('offline');}};
 assert.equal((await verifyMediaObject(broken,expected,'primary',signal())).error.kind,'failed');
 const controller=new AbortController();controller.abort();assert.equal((await verifyMediaObject(broken,expected,'primary',controller.signal)).error.kind,'failed');
});

test('unknown-length oversized verification cancels at the first proven mismatch without draining the object',async()=>{
 const {boundedMediaResponse}=await import('../src/lib/media/store/bounded-response.ts');
 let pulls=0,cancelled=false;const backend={principal:{kind:'service'},async get(_path,{maxBytes,signal}){return boundedMediaResponse(new Response(new ReadableStream({pull(controller){pulls++;controller.enqueue(new Uint8Array(1024));},cancel(){cancelled=true;}})),maxBytes,signal,false);}};
 const result=await verifyMediaObject(backend,expected,'primary',signal());assert.equal(result.error.kind,'failed');assert.match(result.error.message,/exceeds expected/);assert.equal(cancelled,true);assert.ok(pulls<=2,'do not drain a whole oversized object');
});
test('declared unequal length cancels before reading and retains mismatch identity',async()=>{
 const {MediaObjectMismatch}=await import('../src/lib/media/store/verify-object.ts');let cancelled=false;
 const backend={principal:{kind:'service'},async get(){return{data:new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{'content-length':'6'}}),error:null};}};
 const result=await verifyMediaObject(backend,expected,'mirror',signal());assert.ok(result.error instanceof MediaObjectMismatch);assert.equal(cancelled,true);
});

test('encoded wire length does not falsely conflict with an equal decoded object',async()=>{
 const backend={principal:{kind:'service'},async get(){return{data:new Response('photo',{headers:{'content-encoding':'gzip','content-length':'3'}}),error:null};}};
 const result=await verifyMediaObject(backend,expected,'primary',signal());assert.equal(result.error,null);assert.equal(result.data.readBytes,5);
});
