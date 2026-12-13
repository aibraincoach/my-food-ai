import{boundedMediaResponse}from'../src/lib/media/store/bounded-response.ts';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const path='owner/meal/0.jpg',cert={path,sha256:'a'.repeat(64),bytes:10,verified_at:'2026-12-06T08:00:00Z'};
function fixture(data,error=null,rpcRejection=null){const reads=[],signs=[];class MediaFailure extends Error{constructor(kind,message){super(message);this.kind=kind;}}const types={MediaFailure,mediaPathAllowed:(_p,path)=>/^owner\/meal\/[0-9]+[.]jpg$/.test(path)};const catalog={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/media/verified-copy.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:catalog,require:n=>n==='server-only'?{}:types});const selected={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/media/selected-store.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:selected,require:n=>n==='server-only'?{}:n==='./verified-copy'?catalog:types});let queries=0;const db={rpc:async(name,{p_paths})=>{assert.equal(name,'read_media_r2_copies');queries++;if(rpcRejection)throw rpcRejection;return{data:(Array.isArray(data)?data:data?[data]:[]).filter(row=>p_paths.includes(row.path)),error};}};const stores=Object.fromEntries(['r2','supabase'].map(kind=>[kind,{get:async()=>{reads.push(kind);return{data:null,error:new MediaFailure('missing',kind+' unavailable')};},signGet:async(_p,ttl)=>{signs.push({kind,ttl});return{data:{signedUrl:'https://example.invalid/signed'},error:null};}}]));const request=selected.selectedMediaForRequest(db,stores);return{db,stores,reads,signs,queryCount:()=>queries,...request};}
test('an explicit R2 miss tries Supabase once using the same limits',async()=>{
 const f=fixture(cert),options={maxBytes:20,signal:AbortSignal.timeout(100)};
 f.stores.supabase.get=async(actualPath,actualOptions)=>{
  f.reads.push('supabase');
  assert.equal(actualPath,path);assert.equal(actualOptions,options);
  return {data:new Response('retained'),error:null};
 };
 const result=await f.read(path,options);
 assert.equal(await result.data.text(),'retained');
 assert.deepEqual(f.reads,['r2','supabase']);
});
test('a non-missing R2 error remains an error without consulting Supabase',async()=>{
 const f=fixture(cert);
 const error=Object.assign(new Error('unavailable'),{kind:'failed'});
 f.stores.r2.get=async()=>{f.reads.push('r2');return{data:null,error};};
 const result=await f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)});
 assert.equal(result.error,error);
 assert.deepEqual(f.reads,['r2']);
});
test('absent certificate selects only Supabase',async()=>{const f=fixture(null);await f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)});assert.deepEqual(f.reads,['supabase']);});
test('catalog failures and invalid certificates never reach either backend',async()=>{for(const f of[fixture(null,{code:'broken'}),fixture({...cert,sha256:'bad'})]){await assert.rejects(()=>f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)}));assert.deepEqual(f.reads,[]);}});
test('two sequential reads rethrow the cached rejected batch without retry or fallback',{timeout:1000},async()=>{
 const failure=new Error('Synthetic catalog RPC rejection'),f=fixture(null,null,failure);
 for(let attempt=0;attempt<2;attempt++){
  await assert.rejects(()=>f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)}),error=>error===failure);
  assert.equal(f.queryCount(),1,'A rejected choice remains cached for this request');
  assert.deepEqual(f.reads,[],'Catalog rejection must not reach Supabase or R2');
  assert.deepEqual(f.signs,[]);
 }
});
test('bounds refuse before transfers and signing uses60seconds',async()=>{const f=fixture(cert);const response=await f.read(path,{maxBytes:5,signal:AbortSignal.timeout(100)});assert.equal(response.error.kind,'failed');assert.deepEqual(f.reads,[]);await f.sign(path);assert.deepEqual(f.signs,[{kind:'r2',ttl:60}]);});

test('read and sign share one in-flight choice even when the catalog changes',async()=>{
 const f=fixture(null);await f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)});f.db.rpc=()=>{throw Error('A second catalog read changed selection');};await f.sign(path);assert.deepEqual(f.reads,['supabase']);assert.deepEqual(f.signs,[{kind:'supabase',ttl:60}]);
});

test('twenty feed paths are resolved by one batch before reads and signing',async()=>{const paths=Array.from({length:20},(_,i)=>'owner/meal/'+i+'.jpg');const f=fixture(paths.map(path=>({...cert,path})));f.stores.r2.get=async()=>{f.reads.push('r2');return{data:new Response('r2'),error:null};};await f.prepare(paths);for(const path of paths){await f.read(path,{maxBytes:20,signal:AbortSignal.timeout(100)});await f.sign(path);}assert.equal(f.queryCount(),1);assert.equal(f.reads.length,20);assert.ok(f.reads.every(kind=>kind==='r2'));});

test('both selected stores enforce real streaming byte bounds',async()=>{
 for(const [certificate,kind]of[[null,'supabase'],[cert,'r2']]){
  const f=fixture(certificate);let called=0;
  f.stores[kind].get=async(_path,options)=>{called++;assert.equal(options.maxBytes,10);return boundedMediaResponse(new Response('a'.repeat(20)),options.maxBytes,options.signal,false);};
  const result=await f.read(path,{maxBytes:10,signal:AbortSignal.timeout(1000)});
  assert.equal(result.error,null);await assert.rejects(result.data.text(),/byte bound/);assert.equal(called,1);assert.deepEqual(f.reads,[]);
 }
});

test('authorized R2 reads preserve the user principal before looking up a certificate',async()=>{
 const mediaTypes=await import('../src/lib/media/store/types.ts');
 const file=new URL('../src/lib/media/store/read-server.ts',import.meta.url);
 const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const f=fixture(cert);
 const primary={...f.stores.supabase,principal:{kind:'user',userId:'owner'}};
 const exports={};
 const observed=[];
 vm.runInNewContext(source,{exports,require(name){
  if(name==='@/lib/supabase/admin')return{createAdminClient:()=>f.db};
  if(name==='../selected-store')return{selectedMediaForRequest(db,stores){
   assert.equal(db,f.db);
   assert.equal(stores.supabase,primary);
   assert.equal(stores.r2,f.stores.r2);
   return{read:async(...args)=>{observed.push(args);return{data:new Response('R2 bytes'),error:null};}};
  }};
  if(name==='./types')return mediaTypes;
  if(name==='./write-server')return{configuredR2MediaStore:async()=>f.stores.r2};
  return {};
 }});
 const options={maxBytes:20,signal:new AbortController().signal};
 const read=await exports.authorizedR2Read({},primary,options.signal);
 assert.equal((await read('someone-else/meal/0.jpg',options)).error.kind,'denied');
 assert.deepEqual(observed,[]);
 assert.equal(await (await read(path,options)).data.text(),'R2 bytes');
 assert.deepEqual(observed,[[path,options]]);
});
