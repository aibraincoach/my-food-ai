import * as screenRead from '../src/lib/moderation/photo-screen-read.ts';
import * as screening from '../src/lib/moderation/screened-photo.ts';
import * as dualWrite from '../src/lib/media/store/dual-write.ts';
import {dualWriteMediaStore} from '../src/lib/media/store/dual-write.ts';
import {MediaFailure} from '../src/lib/media/store/types.ts';
import * as writeStore from '../src/lib/media/store/write-server.ts';
import * as photoLimits from '../src/lib/media/photo-limits.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import * as photoAccess from '../src/lib/media/photo-access.ts';
import * as mediaStore from '../src/lib/media/store/supabase-server.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';
import * as paths from '../src/lib/posts/stored-photo-paths.ts';
import * as photo from '../src/lib/posts/feed-photo.ts';
const owner='10000000-0000-4000-8000-000000000001',post='20000000-0000-4000-8000-000000000001',id='30000000-0000-4000-8000-000000000001',secret='a'.repeat(32),original=`${owner}/${post}/0.jpg`;
const ownerToken='h.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.s';
const compile=p=>ts.transpileModule(readFileSync(new URL(p,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const storedCode=compile('../src/lib/posts/stored-photo.ts');
function fixture(bytes,{storageStatus=404,storageBody={statusCode:'404'},uploadError=null,wrongSecret=false,deleted=false,transform=photo.resizeSharpPhoto,conflictBytes=null,writerAdapter=writeStore}={}){
 const objects=new Map(),reads=[],writes=[],headers=[],events=[],pendingTasks=[],persistErrors=[];let transforms=0,conflicts=0;
 const db={rpc:async()=>({data:{mode:'legacy'},error:null}),auth:{getSession:async()=>({data:{session:{user:{id:owner},access_token:ownerToken}}})},from(table){return{select(){return this;},eq(){return this;},limit(){return this;},abortSignal(){return this;},maybeSingle:async()=>({data:table==='posts'?{deleted_at:deleted?'2026-11-30':null}:{id,post_id:post,storage_path:original,kind:'photo',photo_secret:wrongSecret?'b'.repeat(32):secret,posts:{visibility:'everyone',deleted_at:deleted?'2026-11-30':null}},error:null})}},storage:{from:()=>({async upload(path,output,options){writes.push({path,options});if(conflictBytes){objects.set(path,conflictBytes);return{error:{statusCode:'409'}};}if(uploadError)return{error:uploadError};if(objects.has(path)){conflicts++;events.push({kind:'upload',path,status:409});return{error:{statusCode:'409'}};}objects.set(path,Buffer.from(output));events.push({kind:'upload',path,status:200});return{error:null};}})}};
 const fetch=async(url,options)=>{assert.equal(url.origin,'https://storage.invalid');assert.equal(options.redirect,'error');assert.ok(options.signal);const path=decodeURIComponent(url.pathname.split('/media/')[1]);reads.push(path);events.push({kind:'read',path});headers.push({...options.headers});return path===original?new Response(bytes):objects.has(path)?new Response(objects.get(path)):storageStatus===400?Response.json(storageBody,{status:400}):new Response(null,{status:storageStatus});};
 const helper={};vm.runInNewContext(storedCode,{exports:helper,require:name=>name==='next/server'?{after:task=>pendingTasks.push(task)}:name==='@/lib/moderation/photo-screen-read'?screenRead:name==='@/lib/moderation/screened-photo'?screening:name==='@/lib/media/store/dual-write'?dualWrite:name==='@/lib/media/store/write-server'?writerAdapter:name==='@/lib/media/photo-limits'?photoLimits:name==='@/lib/cancellation'?cancellationModule:name==='@/lib/media/store/supabase-server'?mediaStore:name==='@/lib/media/store/read-server'?{withR2Reads:async store=>store}:name==='./feed-photo'?{...photo,resizeSharpPhoto:async(...args)=>{transforms++;return transform(...args);}}:paths,console:{error:(...args)=>persistErrors.push(args)},Buffer,URL,fetch,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://storage.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture'}}});
 const route=(file)=>{const out={};vm.runInNewContext(compile(file),{exports:out,require:name=>name==='next/server'?{after:task=>pendingTasks.push(task)}:name==='@/lib/moderation/photo-screen-read'?screenRead:name==='@/lib/moderation/screened-photo'?screening:name==='@/lib/media/store/dual-write'?dualWrite:name==='@/lib/media/store/write-server'?writerAdapter:name==='@/lib/media/photo-limits'?photoLimits:name==='@/lib/cancellation'?cancellationModule:name==='@/lib/media/photo-access'?photoAccess:name==='@/lib/posts/stored-photo'?helper:name==='@/lib/posts/feed-photo'?photo:name==='@/lib/supabase/server'?{createClient:async()=>db}:{createAdminClient:()=>db},Buffer,Response,Request,URL,Uint8Array,AbortSignal,process:{env:{SUPABASE_SECRET_KEY:'sb_secret_fixture_admin',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'}}});return out;};
 const publicRoute=route('../src/app/p/[file]/route.ts'),privateRoute=route('../src/app/api/media/feed/[owner]/[post]/[media]/[variant]/route.ts');
 const invoke=async(route,request,context)=>{const result=await route.GET(request,context);await Promise.all(pendingTasks.splice(0).map(task=>task()));return result;};
 return{db,persistErrors,objects,reads,writes,headers,events,generate:(width,background,requestSignal=new AbortController().signal)=>helper.storedSharpPhoto(db,original,width,{apikey:'sb_publishable_fixture',Authorization:'Bearer '+ownerToken},requestSignal,{kind:'user',userId:owner},undefined,typeof background==='function'?{defer:background,client:()=>db}:background),screened:(width,identity)=>helper.storedSharpPhoto(db,original,width,{apikey:'fixture',Authorization:'Bearer fixture'},new AbortController().signal,{kind:'service'},identity),get conflicts(){return conflicts;},get transforms(){return transforms;},public:width=>invoke(publicRoute,new Request(`https://app.invalid/p/${id}_${secret}_v2_${width}.webp`),{params:Promise.resolve({file:`${id}_${secret}_v2_${width}.webp`})}),private:width=>invoke(privateRoute,new Request(`https://app.invalid/api/media/feed/${owner}/${post}/${id}/sharp-v2-${width}.webp`),{params:Promise.resolve({owner,post,media:id,variant:`sharp-v2-${width}.webp`})})};
}
test('private and public clients share one stored object at every offered width',async()=>{
 const jpeg=await sharp({create:{width:1700,height:1400,channels:3,background:'#a44c32'}}).jpeg().toBuffer();
 for(const width of paths.STORED_PHOTO_WIDTHS){
  const f=fixture(jpeg),read=()=>f.public(width);
  const first=await read();assert.equal(first.status,200);const output=Buffer.from(await first.arrayBuffer());assert.deepEqual(output,await photo.resizeSharpPhoto(jpeg,width));
  const next=await f.private(width);assert.equal(next.status,200);assert.deepEqual(Buffer.from(await next.arrayBuffer()),output);
  assert.equal(f.reads.filter(path=>path===original).length,1);assert.equal(f.transforms,1);assert.equal(f.writes.length,1);assert.equal(f.writes[0].options.upsert,false);assert.equal(f.objects.size,1);
 }
});
test('a storage outage stays visible while deferred persistence failure is logged after serving',async()=>{
 const jpeg=Buffer.from([255,216,255]);
 const outage=fixture(jpeg,{storageStatus:503});assert.equal((await outage.private(1080)).status,503);assert.ok(!outage.reads.includes(original));
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();
 const denied=fixture(source,{uploadError:{statusCode:'403'}});const result=await denied.public(640);assert.equal(result.status,200);assert.equal(denied.persistErrors.length,1);assert.equal(denied.objects.size,0);
});
test('public wrong-secret and deleted guards reject before even reading a stored copy',async()=>{
 for(const options of [{wrongSecret:true},{deleted:true}]){const f=fixture(Buffer.alloc(0),options);assert.equal((await f.public(640)).status,404);assert.deepEqual(f.reads,[]);assert.equal(f.writes.length,0);}
});
test('copy paths are versioned, bounded, and reject traversal or unsupported sizes',()=>{
 assert.equal(paths.storedPhotoPath(original,640),original.replace('.jpg','.sharp-v2-640.webp'));
 for(const [path,width] of [[original,700],['../0.jpg',640],[original+'/../x.jpg',640]])assert.throws(()=>paths.storedPhotoPath(path,width));
});

test('explicit wrapped404 is a miss, and concurrent readers persist one immutable winner',async()=>{
 const jpeg=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();
 const wrapped=fixture(jpeg,{storageStatus:400});assert.equal((await wrapped.private(1080)).status,200);assert.equal(wrapped.writes.length,1);
 const concurrent=fixture(jpeg);const results=await Promise.all([concurrent.public(640),concurrent.public(640)]);assert.ok(results.every(r=>r.status===200));assert.equal(concurrent.objects.size,1);assert.deepEqual(Buffer.from(await results[0].arrayBuffer()),Buffer.from(await results[1].arrayBuffer()));
});

test('every public and private Storage fetch preserves its caller header pair, including race rereads',async()=>{
 const jpeg=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();
 for(const kind of ['public','private']){
  const f=fixture(jpeg),width=kind==='public'?1080:1600;
  const expected=kind==='public'?{apikey:'sb_secret_fixture_admin',Authorization:'Bearer sb_secret_fixture_admin'}:{apikey:'sb_publishable_fixture',Authorization:'Bearer '+ownerToken};
  const results=await Promise.all([f[kind](width),f[kind](width)]);
  assert.ok(results.every(r=>r.status===200));
  assert.equal(f.reads.filter(p=>p===original).length,2);
  assert.ok(f.reads.filter(p=>p.endsWith('.webp')).length>=3,'includes the read after an upload409');
  assert.equal(f.headers.length,f.reads.length);
  for(const headers of f.headers)assert.deepEqual(headers,expected);
  if(kind==='public')assert.ok(f.headers.every(h=>h.apikey!=='sb_publishable_fixture'));
 }
});

test('a non404 Storage auth400 is an error for both routes and never reads the original',async()=>{
 for(const kind of ['public','private']){
  const f=fixture(Buffer.alloc(0),{storageStatus:400,storageBody:{statusCode:'400',error:'InvalidJWT',message:'JWT malformed'}});
  assert.equal((await f[kind](kind==='public'?1080:1600)).status,503);
  assert.equal(f.reads.length,1);assert.equal(f.writes.length,0);assert.ok(!f.reads.includes(original));
 }
});

test('stored copies bypass all four occupied transform slots',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer(),f=fixture(source);assert.equal((await f.public(640)).status,200);const held=Array.from({length:4},()=>photo.reserveFeedPhoto());assert.ok(held.every(Boolean));
 try{assert.equal((await f.public(640)).status,200);assert.equal(f.transforms,1);assert.equal(f.reads.filter(path=>path===original).length,1);}finally{for(const release of held)release();}
});
test('20 simultaneous cold readers execute at most four transforms, and every response succeeds',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();let active=0,peak=0,total=0;
 const transform=async(...args)=>{active++;total++;peak=Math.max(peak,active);try{await new Promise(resolve=>setImmediate(resolve));return await photo.resizeSharpPhoto(...args);}finally{active--;}};
 const fixtures=Array.from({length:20},()=>fixture(source,{transform})),responses=await Promise.all(fixtures.map(f=>f.public(640)));assert.ok(responses.every(r=>r.status===200));assert.equal(total,20);assert.equal(peak,4);assert.equal(active,0);
});
test('a full queue returns the existing503 response without original read, retry or fallback',async()=>{
 const held=Array.from({length:4},()=>photo.reserveFeedPhoto()),controllers=Array.from({length:photo.MAX_PHOTO_WAITERS},()=>new AbortController());const pending=controllers.map(c=>photo.waitForFeedPhoto(c.signal).catch(()=>null));
 try{const f=fixture(Buffer.from([255,216,255]));const result=await f.public(640);assert.equal(result.status,503);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal(f.reads.length,1);assert.ok(!f.reads.includes(original));assert.equal(f.transforms,0);assert.equal(f.writes.length,0);}finally{for(const c of controllers)c.abort();await Promise.all(pending);for(const release of held)release();}
});

test('two creators of the same missing copy both return200; the409loser reads the immutable winner',async()=>{
 const jpeg=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer(),f=fixture(jpeg);
 const responses=await Promise.all([f.public(640),f.public(640)]);assert.ok(responses.every(response=>response.status===200));assert.equal(f.transforms,2);assert.equal(f.conflicts,1);assert.equal(f.writes.length,2);assert.ok(f.writes.every(write=>write.options.upsert===false));
 const loser=f.events.findIndex(event=>event.kind==='upload'&&event.status===409);assert.ok(loser>=0);assert.ok(f.events.slice(loser+1).some(event=>event.kind==='read'&&event.path===paths.storedPhotoPath(original,640)),'409 is followed by a read of the stored winner');
 const first=Buffer.from(await responses[0].arrayBuffer()),second=Buffer.from(await responses[1].arrayBuffer());assert.deepEqual(first,second);assert.deepEqual(first,f.objects.get(paths.storedPhotoPath(original,640)));assert.equal(f.objects.size,1);
});

test('a deferred immutable conflict never overwrites the stored winner and is reported',async()=>{const original=await sharp({create:{width:16,height:16,channels:3,background:'#f00'}}).jpeg().toBuffer(),other=await sharp({create:{width:16,height:16,channels:3,background:'#00f'}}).webp().toBuffer();const f=fixture(original,{conflictBytes:other});const response=await f.public(640);assert.equal(response.status,200);assert.equal(f.persistErrors.length,1);assert.equal(f.writes.length,1);assert.equal(f.writes[0].options.upsert,false);assert.deepEqual([...f.objects.values()][0],other);});

test('actual dual-store races preserve mirror conflicts and reconcile equal bytes for both audiences',async()=>{
 const original=await sharp({create:{width:16,height:16,channels:3,background:'#f00'}}).jpeg().toBuffer(),wrong=await sharp({create:{width:16,height:16,channels:3,background:'#00f'}}).webp().toBuffer(),expected=await photo.resizeSharpPhoto(original,640);
 for(const audience of ['public','private'])for(const equal of [false,true]){
  let f,mirrorWrites=0;
  const primary={principal:{kind:'service'},async put(path,bytes,options){assert.equal(options.upsert,false);if(f.objects.has(path))return{data:null,error:new MediaFailure('exists','exists')};f.objects.set(path,Buffer.from(bytes));return{data:{path},error:null};},async get(path){return{data:new Response(f.objects.get(path)),error:null};}};
  const mirror={principal:{kind:'service'},async put(_path,_bytes,options){assert.equal(options.upsert,false);mirrorWrites++;return{data:null,error:new MediaFailure('exists','existing mirror')};},async get(){return{data:new Response(equal?expected:wrong),error:null};}};
  const dual=dualWriteMediaStore(primary,mirror),writerAdapter={serviceWriteMediaStore:async()=>dual,userWriteMediaStore:async()=>dual};
  f=fixture(original,{writerAdapter});const response=await f[audience](640);
  assert.equal(response.status,200);assert.equal(f.persistErrors.length,equal?0:1);assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected);
  assert.equal(mirrorWrites,1);assert.equal(f.objects.size,1,'retain acknowledged primary instead of deleting it');assert.deepEqual([...f.objects.values()][0],expected);
 }
});


test('screened serving bypasses unbound cached derivatives and rejects replacement bytes',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#75a934'}}).jpeg().toBuffer();
 const replacement=await sharp({create:{width:16,height:16,channels:3,background:'#f22'}}).jpeg().toBuffer();
 const expected={generation:id,sha256:screening.photoInputDigest(source)};
 const f=fixture(source);f.objects.set(paths.storedPhotoPath(original,640),Buffer.from('unbound derivative'));
 assert.deepEqual(await f.screened(640,expected),await photo.resizeSharpPhoto(source,640));
 assert.deepEqual(f.reads,[original]);assert.equal(f.writes.length,0);assert.equal(f.transforms,1);
 const changed=fixture(replacement);changed.objects.set(paths.storedPhotoPath(original,640),Buffer.from('unbound derivative'));
 await assert.rejects(changed.screened(640,expected),/differs/);assert.equal(changed.transforms,0);assert.equal(changed.writes.length,0);
});

test('a missing width returns its generated bytes before deferred dual persistence',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer();let release,entered=false;const gate=new Promise(r=>release=r),tasks=[];
 const writerAdapter={...writeStore,async userWriteMediaStore(){return{async put(){entered=true;await gate;return{data:{path:original},error:null};}};}};
 const f=fixture(jpeg,{writerAdapter});let output;
 try{output=await Promise.race([f.generate(640,task=>tasks.push(task)),new Promise(r=>setTimeout(()=>r('blocked-on-write'),80))]);}finally{release();}
 assert.notEqual(output,'blocked-on-write');assert.equal(entered,false);assert.equal(tasks.length,1);assert.deepEqual(Buffer.from(output),await photo.resizeSharpPhoto(jpeg,640));await tasks[0]();assert.equal(entered,true);
});

test('deferred persistence gets a fresh client and survives the completed request deadline',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer(),f=fixture(jpeg),tasks=[],request=new AbortController();let clients=0;
 const bytes=await f.generate(640,{defer:task=>tasks.push(task),client:signal=>{clients++;assert.ok(signal instanceof AbortSignal);assert.notEqual(signal,request.signal);assert.equal(signal.aborted,false);return f.db;}},request.signal);
 assert.ok(bytes.length>0);assert.equal(clients,0);request.abort();await tasks[0]();assert.equal(clients,1);assert.equal(f.writes.length,1);assert.equal(f.persistErrors.length,0);
});
test('removed references and failed fresh auth never write after the response',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer();
 for(const fail of [true,false]){const f=fixture(jpeg),tasks=[];const bytes=await f.generate(640,{defer:task=>tasks.push(task),client:()=>{if(fail)throw Error('Auth unavailable');return{from(){return{select(){return this;},eq(){return this;},limit(){return this;},abortSignal(){return this;},async maybeSingle(){return{data:null,error:null};}};}};}});
 assert.ok(bytes.length>0);await assert.doesNotReject(tasks[0]());assert.equal(f.writes.length,0);assert.equal(f.persistErrors.length,fail?1:0);}
});
test('synchronous operator callers still receive immutable persistence failures',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer(),writerAdapter={...writeStore,async userWriteMediaStore(){return{async put(){return{data:null,error:new MediaFailure('failed','verification refused')};}};}},f=fixture(jpeg,{writerAdapter});await assert.rejects(f.generate(640),/verification refused/);
});

test('deferred failures report only non-secret kind, side and width',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer(),tasks=[],writerAdapter={...writeStore,async userWriteMediaStore(){return{async put(){return{data:null,error:new dualWrite.DualMediaWriteFailure('mirror','write',new MediaFailure('failed','Authorization Bearer sensitive-example-secret'))};}};}},f=fixture(jpeg,{writerAdapter});
 await f.generate(640,task=>tasks.push(task));await tasks[0]();assert.equal(f.persistErrors.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.persistErrors[0][1])),{width:640,kind:'failed',side:'mirror'});assert.ok(!JSON.stringify(f.persistErrors).includes('sensitive-example-secret'));
});
test('an immediately available transform slot does not repeat a just-missed cache read',async()=>{
 const jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer(),f=fixture(jpeg);
 const bytes=await f.generate(640);assert.ok(bytes.length>0);assert.equal(f.reads.filter(p=>p===paths.storedPhotoPath(original,640)).length,1);
});
test('a queued transform slot still rechecks the cache after waiting',async()=>{
 const held=Array.from({length:4},()=>photo.reserveFeedPhoto());assert.ok(held.every(Boolean));
 const controller=new AbortController(),jpeg=await sharp({create:{width:80,height:60,channels:3,background:'orange'}}).jpeg().toBuffer(),f=fixture(jpeg),pending=f.generate(640,undefined,controller.signal);
 try{await new Promise(r=>setTimeout(r,10));assert.equal(f.reads.filter(p=>p===paths.storedPhotoPath(original,640)).length,1);held.shift()();const result=await pending;assert.ok(result.length>0);assert.equal(f.reads.filter(p=>p===paths.storedPhotoPath(original,640)).length,2);}
 finally{controller.abort();for(const release of held)release();await pending.catch(()=>{});}
});
