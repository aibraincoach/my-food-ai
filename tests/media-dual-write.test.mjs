import test from 'node:test';
import assert from 'node:assert/strict';
import {dualWriteMediaStore,mirrorLoadedMedia,isDualMediaWriteFailure} from '../src/lib/media/store/dual-write.ts';
const path='alice/post/0.jpg',body=text=>new TextEncoder().encode(text),options={contentType:'image/jpeg',upsert:false};
function fixture(){
 const events=[],primaryObjects=new Map(),mirrorObjects=new Map(),faults={};
 function backend(side,objects){return{principal:{kind:'user',userId:'alice'},async put(key,bytes,opts){events.push(side+':put');assert.equal(opts.upsert,false);if(faults[side+'PutBefore'])return{data:null,error:{kind:'failed'}};if(objects.has(key))return{data:null,error:{kind:'exists'}};objects.set(key,Buffer.from(bytes));if(faults[side+'PutAfter']){faults[side+'PutAfter']=false;return{data:null,error:{kind:'failed'}};}return{data:{path:key},error:null};},async get(key){events.push(side+':get');if(faults[side+'Get'])throw Error('read aborted');return objects.has(key)?{data:new Response(objects.get(key),{headers:{'content-type':'image/jpeg','cache-control':'max-age=60'}}),error:null}:{data:null,error:{kind:'missing'}};},async remove(keys){events.push(side+':remove');if(faults[side+'Remove'])return{data:null,error:{kind:'failed'}};keys.forEach(key=>objects.delete(key));return{data:null,error:null};},async signGet(){events.push(side+':signGet');return{data:{signedUrl:'primary'},error:null};},async signGetMany(){events.push(side+':signGetMany');return{data:[],error:null};},async signPut(){events.push(side+':signPut');return{data:{signedUrl:'primary'},error:null};},async list(){events.push(side+':list');return{data:{entries:[],nextCursor:null},error:null};}};}
 const primary=backend('primary',primaryObjects),mirror=backend('mirror',mirrorObjects),store=dualWriteMediaStore(primary,mirror);
 return{events,primaryObjects,mirrorObjects,faults,primary,mirror,store};
}
test('primary is the arbiter; both stored objects are verified before success',async()=>{
 const f=fixture(),result=await f.store.put(path,body('photo'),options);assert.equal(result.error,null);
 assert.deepEqual(f.events,['primary:put','primary:get','mirror:put','mirror:get']);assert.deepEqual(f.primaryObjects.get(path),f.mirrorObjects.get(path));
});
test('primary failure or denied scope never writes a mirror',async()=>{
 const f=fixture();f.faults.primaryPutBefore=true;
 assert.ok(isDualMediaWriteFailure((await f.store.put(path,body('photo'),options)).error));assert.ok(f.events.every(e=>e.startsWith('primary:')));
 f.events.length=0;assert.ok((await f.store.put('bob/post/0.jpg',body('photo'),options)).error);assert.deepEqual(f.events,[]);
});
test('mirror failure is visible and retry reconciles the existing primary without overwrite',async()=>{
 const f=fixture();f.faults.mirrorPutBefore=true;const failed=await f.store.put(path,body('photo'),options);
 assert.ok(isDualMediaWriteFailure(failed.error));assert.ok(isDualMediaWriteFailure(Error('outer',{cause:failed.error})));assert.equal(f.primaryObjects.get(path).toString(),'photo');assert.equal(f.mirrorObjects.size,0);
 f.faults.mirrorPutBefore=false;assert.equal((await f.store.put(path,body('photo'),options)).error,null);assert.equal(f.mirrorObjects.get(path).toString(),'photo');
});
test('same existing bytes pass; differing bytes and upsert requests cannot replace either key',async()=>{
 const f=fixture();await f.store.put(path,body('photo'),options);assert.equal((await f.store.put(path,body('photo'),options)).error,null);
 assert.ok((await f.store.put(path,body('other'),{...options,upsert:true})).error);assert.equal(f.primaryObjects.get(path).toString(),'photo');assert.equal(f.mirrorObjects.get(path).toString(),'photo');
 f.mirrorObjects.set(path,Buffer.from('other'));assert.ok((await f.store.put(path,body('photo'),options)).error);assert.equal(f.mirrorObjects.get(path).toString(),'other');
});
test('a lost primary or mirror acknowledgement is reconciled against actual bytes',async()=>{
 for(const side of ['primary','mirror']){const f=fixture();f.faults[side+'PutAfter']=true;assert.equal((await f.store.put(path,body('photo'),options)).error,null);assert.equal(f.primaryObjects.get(path).toString(),'photo');assert.equal(f.mirrorObjects.get(path).toString(),'photo');}
});
test('concurrent different creators cannot split the two stores',async()=>{
 const f=fixture(),results=await Promise.all(['first','other'].map(value=>f.store.put(path,body(value),options)));
 assert.equal(results.filter(r=>r.error===null).length,1);assert.equal(f.primaryObjects.get(path).toString(),f.mirrorObjects.get(path).toString());assert.equal(f.events.filter(e=>e==='mirror:put').length,1);
});
test('copy reads the primary source and creates a mirror destination even when mirror has no source',async()=>{
 const f=fixture();f.primaryObjects.set(path,Buffer.from('photo'));const destination='alice/post/copy.jpg';
 assert.equal((await f.store.copy(path,destination)).error,null);assert.equal(f.primaryObjects.get(destination).toString(),'photo');assert.equal(f.mirrorObjects.get(destination).toString(),'photo');assert.equal(f.mirrorObjects.has(path),false);
});
test('cleanup deletes mirror first so a failed attempt leaves primary listing available for retry',async()=>{
 const f=fixture();await f.store.put(path,body('photo'),options);f.events.length=0;f.faults.mirrorRemove=true;
 assert.ok((await f.store.remove([path])).error);assert.equal(f.primaryObjects.has(path),true);assert.deepEqual(f.events,['mirror:remove']);
 f.faults.mirrorRemove=false;f.events.length=0;assert.equal((await f.store.remove([path])).error,null);assert.deepEqual(f.events,['mirror:remove','primary:remove']);assert.equal((await f.store.remove([path])).error,null);
});
test('empty and 1000-path cleanup are bounded; 1001 is rejected before either backend',async()=>{
 const f=fixture();assert.equal((await f.store.remove([])).error,null);assert.deepEqual(f.events,[]);
 assert.equal((await f.store.remove(Array(1000).fill(path))).error,null);f.events.length=0;assert.ok((await f.store.remove(Array(1001).fill(path))).error);assert.deepEqual(f.events,[]);
});
test('normal reads, URL signing and listing touch the primary only',async()=>{
 const f=fixture();f.primaryObjects.set(path,Buffer.from('photo'));await f.store.get(path,{});await f.store.signGet(path,60);await f.store.signGetMany([path],60);await f.store.signPut(path,{upsert:false});await f.store.list('alice/post',{limit:100});assert.ok(f.events.every(e=>e.startsWith('primary:')));
});
test('worker mirroring reuses already loaded original bytes without a second primary download',async()=>{
 const f=fixture();f.primaryObjects.set(path,Buffer.from('photo'));assert.equal((await mirrorLoadedMedia(f.primary,f.mirror,path,body('photo'),options)).error,null);assert.deepEqual(f.events,['mirror:put','mirror:get']);
});
test('an aborted verification is a visible failure and never starts mirror writing',async()=>{
 const f=fixture();f.faults.primaryGet=true;const result=await f.store.put(path,body('photo'),options);assert.ok(result.error);assert.ok(f.events.every(e=>e.startsWith('primary:')));
});

test('typed source failures remain distinguishable; ambiguous outages enter the existing bounded retry policy',async()=>{
 const {DualMediaWriteFailure}=await import('../src/lib/media/store/dual-write.ts');
 const {MediaFailure}=await import('../src/lib/media/store/types.ts');
 const {isRetriable}=await import('../src/lib/worker/errors.ts');
 for(const kind of ['missing','denied','exists']){const error=new DualMediaWriteFailure('primary','read',new MediaFailure(kind,'fixture'));assert.equal(error.kind,kind);assert.equal(isRetriable(error),false);}
 const f=fixture();f.faults.mirrorPutBefore=true;const result=await f.store.put(path,body('photo'),options);assert.equal(result.error.kind,'failed');assert.equal(isRetriable(result.error),true);
 const {readFileSync}=await import('node:fs');const sql=readFileSync(new URL('../supabase/migrations/0089_stale_state_pt409.sql',import.meta.url),'utf8');assert.match(sql,/if not p_retriable or v_job.attempts>=3 then/);assert.match(sql,/update public.posts set status='failed'/);
});

test('a missing read-back after acknowledged PUT is a write failure, not a missing source',async()=>{
 const f=fixture();f.mirror.put=async()=>({data:{path},error:null});const result=await f.store.put(path,body('photo'),options);assert.equal(result.error.kind,'failed');assert.equal(result.error.status,503);
});

test('existing immutable bytes that differ are a permanent conflict, while read outages retry',async()=>{
 const {isRetriable}=await import('../src/lib/worker/errors.ts');const f=fixture();await f.store.put(path,body('photo'),options);const conflict=await f.store.put(path,body('other'),options);assert.equal(conflict.error.kind,'exists');assert.equal(conflict.error.status,409);assert.equal(isRetriable(conflict.error),false);
 f.faults.primaryGet=true;const readFailure=await f.store.put(path,body('photo'),options);assert.equal(readFailure.error.status,503);assert.equal(isRetriable(readFailure.error),true);
});

test('bounded backend classifies longer, shorter prefix and same-size different existing bytes as permanent conflicts',async()=>{
 const {boundedMediaResponse}=await import('../src/lib/media/store/bounded-response.ts');
 for(const [stored,attempted] of [['original-long','x'],['prefix','prefix-longer'],['photo','other']]){
  const f=fixture();f.primaryObjects.set(path,Buffer.from(stored));f.mirrorObjects.set(path,Buffer.from(stored));
  const read=objects=>async(key,{maxBytes,signal})=>boundedMediaResponse(new Response(objects.get(key),{headers:{'content-length':String(objects.get(key).length)}}),maxBytes,signal,false);
  f.primary.get=read(f.primaryObjects);f.mirror.get=read(f.mirrorObjects);
  const result=await f.store.put(path,body(attempted),options);assert.equal(result.error.kind,'exists',stored+' / '+attempted);assert.equal(result.error.status,409);assert.equal(f.primaryObjects.get(path).toString(),stored);
 }
});

test('R2-only avatar and generated-photo writes leave no primary object and verify the R2 bytes',async()=>{
 const {r2OnlyMediaStore}=await import('../src/lib/media/store/r2-only.ts');
 for(const key of ['alice/avatar/id/96.webp','alice/post/0.sharp-v2-320.webp']){
  const f=fixture(),store=r2OnlyMediaStore(f.primary,f.mirror);
  assert.equal((await store.put(key,body('photo'),options)).error,null);
  assert.equal(f.primaryObjects.size,0);assert.equal(f.mirrorObjects.get(key).toString(),'photo');
  assert.ok(!f.events.includes('primary:put'));
 }
});

test('publish retires staging in the same request after RPC commit; an RPC failure keeps the source',async()=>{
 const {publishUpload}=await import('../src/lib/posts/upload-draft.ts');
 const previous=process.env.MEDIA_WRITE_MODE;process.env.MEDIA_WRITE_MODE='r2-only';const oldRead=process.env.MEDIA_READ_MODE;process.env.MEDIA_READ_MODE='r2';
 try{
  for(const fail of [false,true]){
   const f=fixture();f.primaryObjects.set(path,Buffer.from('photo'));
   const draftTable=()=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{venue:null},error:null})};return q;};
   const db={from:table=>{assert.equal(table,'post_upload_drafts');return draftTable();},storage:{from:()=>({remove:async keys=>f.primary.remove(keys)})},async rpc(){assert.equal(f.primaryObjects.size,1,'source survives until commit');return fail?{data:null,error:{message:'failed'}}:{data:'post',error:null};}};
   const mirror=async()=>{const result=await mirrorLoadedMedia(f.primary,f.mirror,path,body('photo'),options);assert.equal(result.error,null);return[path];};
   if(fail)await assert.rejects(publishUpload(db,'alice','post','en',mirror));
   else assert.equal(await publishUpload(db,'alice','post','en',mirror),'post');
   assert.equal(f.primaryObjects.size,fail?1:0);assert.equal(f.mirrorObjects.size,1);
  }
 }finally{if(previous===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=previous;if(oldRead===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=oldRead;}
});

test('attach and leftovers remove source and destination staging only after the completion RPC',async()=>{
 const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm'),{default:ts}=await import('typescript');
 const {retirePrimaryCopies}=await import('../src/lib/media/store/write-server.ts');
 const capture=await import('../src/lib/posts/capture-failure.ts');
 const code=ts.transpileModule(readFileSync(new URL('../src/lib/posts/attach-photo.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const previous=process.env.MEDIA_WRITE_MODE;process.env.MEDIA_WRITE_MODE='r2-only';const oldRead=process.env.MEDIA_READ_MODE;process.env.MEDIA_READ_MODE='r2';
 try{for(const notEaten of [false,true]){
  const f=fixture(),source='alice/stage/0.jpg',target='alice/post/1.jpg';
  for(const key of [source,source.replace('.jpg','.feed.jpg')])f.primaryObjects.set(key,Buffer.from('photo'));
  const db={storage:{from:()=>({remove:async keys=>f.primary.remove(keys)})},
   from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{status:'queued',run_after:'2999-01-01'},error:null})})})}),
   async rpc(name){if(name==='prepare_post_photo_attachment')return{data:{id:'attachment',cleanup_job_id:'lease',target_path:target},error:null};
    assert.equal(f.primaryObjects.size,4,'all staging survives until completion');return{data:'media',error:null};}};
  const exports={};runInNewContext(code,{exports,Date,Map,Error,Uint8Array,require(name){
   if(name==='@/lib/media/store/dual-write')return{isDualMediaWriteFailure};
   if(name==='@/lib/media/store/write-server')return{serviceWriteMediaStore:async()=>f.store,retirePrimaryCopies};
   if(name==='@/lib/posts/capture-failure')return capture;
   if(name==='@/lib/worker/errors')return{ioError:()=>Error('io')};throw Error(name);
  }});
  await exports.attachPostPhoto(db,'post','alice',{path:source,width:10,height:10},notEaten);
  assert.equal(f.primaryObjects.size,0);assert.equal(f.mirrorObjects.size,2);
  assert.equal(f.mirrorObjects.get(target).toString(),'photo');
 }}finally{if(previous===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=previous;if(oldRead===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=oldRead;}
});

test('R2 cleanup pages through R2-only derivatives and primary-only staging',async()=>{
 const {r2CleanupMediaStore}=await import('../src/lib/media/store/r2-only.ts');
 const f=fixture();
 f.primary.list=async()=>({data:{entries:[{name:'stage.jpg',directory:false}],nextCursor:null},error:null});
 f.mirror.list=async(_dir,{cursor})=>({data:{entries:[{name:cursor?'card.png':'0.sharp-v2-320.webp',directory:false}],nextCursor:cursor?null:'second'},error:null});
 const store=r2CleanupMediaStore(f.primary,f.mirror),entries=[];let cursor;
 do{const result=await store.list('alice/post',{limit:1,cursor});assert.equal(result.error,null);entries.push(...result.data.entries.map(e=>e.name));cursor=result.data.nextCursor;}while(cursor);
 assert.deepEqual(entries,['0.sharp-v2-320.webp','card.png','stage.jpg']);
});
