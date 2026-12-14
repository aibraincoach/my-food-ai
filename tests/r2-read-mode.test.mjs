// #1486 R2-only serving (planner 12-14 04:05Z, RT: no fallback). Shared post
// readers learn the read mode from an env-only module; every serving read of a
// Supabase-built store goes through withR2Reads, which in r2 mode reads R2 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {validateMediaModes,mediaReadsUseR2} from '../src/lib/media/store/read-mode.ts';
import * as mediaTypes from '../src/lib/media/store/types.ts';
const src=f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8');
const owner='10000000-0000-4000-8000-000000000001',other='20000000-0000-4000-8000-000000000002';
const mine=`${owner}/p/0.jpg`,theirs=`${other}/p/0.jpg`;

test('read mode: supabase by default, r2 when set, anything else throws',()=>{
  const before=process.env.MEDIA_READ_MODE,writeBefore=process.env.MEDIA_WRITE_MODE;
  try{
    delete process.env.MEDIA_READ_MODE;assert.equal(mediaReadsUseR2(),false);
    process.env.MEDIA_WRITE_MODE='dual';process.env.MEDIA_READ_MODE='r2';assert.equal(mediaReadsUseR2(),true);
    process.env.MEDIA_READ_MODE='R2';assert.throws(mediaReadsUseR2,/Invalid media read mode/);
  }finally{if(before===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=before;if(writeBefore===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=writeBefore;}
});

function harness(r2Mode){
  const calls=[];
  const supabase={principal:{kind:'user',userId:owner}};
  for(const m of ['get','download','signGet','signGetMany','list','put','copy','remove','signPut'])
    supabase[m]=async(...args)=>{calls.push(['supabase',m,args[0]]);return{data:m==='signGetMany'?[]:{},error:null};};
  const r2={principal:{kind:'service'}};
  for(const m of ['get','download','signGet','list'])r2[m]=async path=>{calls.push(['r2',m,path]);return path.includes('missing')?{data:null,error:new mediaTypes.MediaFailure('missing','gone')}:{data:'r2:'+path,error:null};};
  r2.signGetMany=async paths=>{calls.push(['r2','signGetMany',paths]);return{data:paths.map(path=>({path,signedUrl:'https://r2.invalid/'+path,error:null})),error:null};};
  const code=ts.transpileModule(src('lib/media/store/read-server.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules={'server-only':{},'@/lib/cancellation':{abortSignals:{any:a=>a[0],timeout:()=>new AbortController().signal}},'@/lib/profile/avatar':{MAX_AVATAR_UPLOAD_BYTES:1},
    './types':mediaTypes,'./supabase-server':{serviceMediaStore:()=>supabase,streamingUserMediaStore:()=>supabase},
    './write-server':{configuredR2MediaStore:async()=>r2},'./read-mode':{mediaReadsUseR2:()=>r2Mode}};
  const exports={};vm.runInNewContext(code,{exports,require:name=>{if(!(name in modules))throw Error('unmapped '+name);return modules[name];}});
  return{calls,supabase,withR2Reads:exports.withR2Reads};
}

test('supabase read mode returns the very same store',async()=>{
  const h=harness(false);assert.equal(await h.withR2Reads(h.supabase),h.supabase);
});

test('r2 mode: every read goes to R2 under the store principal, never to Supabase, and a miss is an error',async()=>{
  const h=harness(true),store=await h.withR2Reads(h.supabase),signal=new AbortController().signal;
  assert.equal((await store.get(mine,{maxBytes:9,signal})).data,'r2:'+mine);
  assert.equal((await store.download(mine)).data,'r2:'+mine);
  assert.equal((await store.signGet(mine,60)).data,'r2:'+mine);
  assert.equal((await store.list(`${owner}/p`,{limit:1})).data,'r2:'+`${owner}/p`);
  const missing=await store.get(`${owner}/p/missing.jpg`,{maxBytes:9,signal});
  assert.equal(missing.error.kind,'missing','a missing R2 object is an error, not a Supabase read');
  assert.ok(h.calls.every(([side])=>side==='r2'),'no Supabase read in r2 mode: '+JSON.stringify(h.calls));
});

test('r2 mode: a foreign path is denied with no request, and a mixed batch signs only permitted paths',async()=>{
  const h=harness(true),store=await h.withR2Reads(h.supabase);
  for(const result of [await store.get(theirs,{maxBytes:9,signal:new AbortController().signal}),await store.download(theirs),await store.signGet(theirs,60),await store.list(`${other}/p`,{limit:1})])
    assert.equal(result.error.kind,'denied');
  const nothing=await store.signGetMany([theirs],60);
  assert.deepEqual(nothing.data.map(entry=>[entry.signedUrl,entry.failureKind]),[[null,'denied']]);
  assert.deepEqual(h.calls,[],'denied without any store request, as the Supabase store does');
  const batch=await store.signGetMany([theirs,mine],60);
  assert.deepEqual(batch.data.map(entry=>entry.signedUrl),[null,'https://r2.invalid/'+mine]);
  assert.deepEqual(h.calls,[['r2','signGetMany',[mine]]]);
});

test('r2 mode: writes stay on the wrapped store',async()=>{
  const h=harness(true),store=await h.withR2Reads(h.supabase);
  await store.put(mine,new Uint8Array(1),{contentType:'image/jpeg',upsert:false});await store.remove([mine]);
  assert.deepEqual(h.calls.map(([side,m])=>side+':'+m),['supabase:put','supabase:remove']);
});

test('guard: serving call sites never read a Supabase store without withR2Reads',()=>{
  // Client-shared readers stay free of server-only code and sign nothing in r2 mode.
  for(const f of ['lib/posts/deleted.ts','lib/posts/items.ts','lib/posts/feed.ts']){
    assert.doesNotMatch(src(f),/^import .*'@\/lib\/media\/store\/read-server'/m,f);
  }
  assert.match(src('lib/posts/items.ts'),/const sign=paths\.length>0&&!useMaskRoute&&\(Boolean\(mediaStore\)\|\|!r2\);/);
  assert.match(src('lib/posts/deleted.ts'),/if\(mediaReadsUseR2\(\)\)return rows\.map/);
  // Server serving sites build their Supabase store inside withR2Reads(...).
  for(const [f,re] of [
    ['lib/posts/stored-photo.ts',/const served = await withR2Reads\(store\);/],
    ['lib/agents/ops.ts',/getPostDetail\(db, postId, 'UTC', await withR2Reads\(serviceMediaStore\(db\)\)\)/],
    ['lib/admin/content.ts',/const store=await withR2Reads\(serviceMediaStore\(/],
    ['lib/media/store/read-server.ts',/const store = await withR2Reads\(serviceMediaStore\(db\)\);/],
  ])assert.match(src(f),re,f);
  // Every read in stored-photo uses the wrapped store, the write-conflict re-read too (reviewer R1, e658b0df).
  assert.doesNotMatch(src('lib/posts/stored-photo.ts'),/\bstore\.get\(/);
  // Only the wrapper decides; the old per-path selection and fallback are gone.
  assert.doesNotMatch(src('lib/media/store/read-server.ts'),/selectedMediaForRequest|chooseMediaStores/);
  assert.doesNotMatch(src('lib/agents/ops.ts'),/getPostCards?\([^)]*serviceMediaStore/);
});

test('R2-only serving refuses a deployment that no longer mirrors new uploads',()=>{
 const read=process.env.MEDIA_READ_MODE,write=process.env.MEDIA_WRITE_MODE;
 try{process.env.MEDIA_READ_MODE='r2';delete process.env.MEDIA_WRITE_MODE;assert.throws(mediaReadsUseR2,/requires dual/);process.env.MEDIA_WRITE_MODE='supabase';assert.throws(mediaReadsUseR2,/requires dual/);}
 finally{if(read===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=read;if(write===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=write;}
});

test('r2-only writes cannot retire staging while serving still reads Supabase',()=>{
 assert.throws(()=>validateMediaModes('supabase','r2-only'),/require R2 reads/);
 assert.equal(validateMediaModes('r2','r2-only').writeMode,'r2-only');
});
