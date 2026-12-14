import * as nodeCrypto from 'node:crypto';
import * as primaryStore from '../src/lib/media/store/supabase-server.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {validateMediaModes} from '../src/lib/media/store/read-mode.ts';
import * as dualWrites from '../src/lib/media/store/dual-write.ts';
import {DualMediaWriteFailure,isDualMediaWriteFailure} from '../src/lib/media/store/dual-write.ts';
const source=ts.transpileModule(readFileSync(new URL('../src/lib/media/store/write-server.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function factory(env={},failCreationOnce=false,mirrorStore={},recorderFails=false,clearFails=false){const calls=[],primary={principal:{kind:'service'}},user={principal:{kind:'user',userId:'alice'}},exports={};vm.runInNewContext(source,{exports,process:{env},URL,Error,Uint8Array,ArrayBuffer,Blob,console:{error(){}},require(name){
 if(name==='server-only')return{};if(name==='./read-mode')return{validateMediaModes};if(name==='node:crypto')return nodeCrypto;
 if(name==='./retire-primary-server')return{recordFailedPrimaryStaging:async(_db,paths)=>{calls.push(['record-staging',...paths]);if(recorderFails)throw Error('record failure');},clearRemovedPrimaryRetries:async(_db,paths)=>{calls.push(['clear-staging',...paths]);if(clearFails)throw Error('clear failure');}};
 if(name==='./supabase')return{userMediaStore:()=>user};
 if(name==='./supabase-server')return{serviceMediaStore:()=>primary,streamingUserMediaStore:(_client,id,context)=>{calls.push(['session',id,context.headers.Authorization]);return user;}};
 if(name==='./dual-write')return{...dualWrites,DualMediaWriteFailure,isDualMediaWriteFailure,dualWriteMediaStore:(p,m)=>{calls.push(['dual',p.principal.kind,m.principal.kind]);return{...p,dual:true};}};
 if(name==='./s3-server')return{createS3MediaStore:(config,principal)=>{if(failCreationOnce){failCreationOnce=false;throw Error('creation unavailable');}calls.push(['s3',config.bucket,principal.kind]);return{principal,...mirrorStore,scoped:next=>({principal:next,...mirrorStore})};}};
 throw Error(name);
}});return{...exports,calls,primary,user};}
const settings={MEDIA_WRITE_MODE:'dual',NEXT_PUBLIC_SUPABASE_URL:'https://primary.supabase.co',SUPABASE_SECRET_KEY:'fixture-service',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture-public',R2_ACCOUNT_ID:'a'.repeat(32),R2_BUCKET:'fixture',R2_ACCESS_KEY_ID:'fixture-access',R2_SECRET_ACCESS_KEY:'fixture-secret'};
test('default mode returns the existing stores without a session or R2 configuration',async()=>{const f=factory(),never={auth:{getSession(){assert.fail('off mode read session');}}};assert.equal(await f.serviceWriteMediaStore(never),f.primary);assert.equal(await f.userWriteMediaStore(never,'alice'),f.user);assert.deepEqual(f.calls,[]);});
test('unknown mode fails visibly and dual mode requires configured mirror',async()=>{assert.throws(()=>factory({MEDIA_WRITE_MODE:'typo'}).mediaDualWriteEnabled(),/Invalid/);const f=factory({MEDIA_WRITE_MODE:'dual'});await assert.rejects(f.serviceWriteMediaStore({}),isDualMediaWriteFailure);});
test('dual service writer reuses a configured client and refuses account mismatch',async()=>{const f=factory({...settings});assert.equal((await f.serviceWriteMediaStore({})).dual,true);await f.serviceWriteMediaStore({});assert.equal(f.calls.filter(c=>c[0]==='s3').length,1);await assert.rejects(factory({...settings,R2_ENDPOINT:'https://other.r2.cloudflarestorage.com'}).serviceWriteMediaStore({}),isDualMediaWriteFailure);});
test('dual user writer binds primary reads to the authenticated viewer, refusing another principal',async()=>{const f=factory({...settings});const client={auth:{getSession:async()=>({data:{session:{user:{id:'alice'},access_token:'fixture-token'}}})}};assert.equal((await f.userWriteMediaStore(client,'alice')).dual,true);assert.deepEqual(f.calls[0],['session','alice','Bearer fixture-token']);await assert.rejects(f.userWriteMediaStore(client,'bob'),isDualMediaWriteFailure);});

test('dual mask attempts persist their fresh immutable keys and never request an upsert',async()=>{
 const {randomUUID}=await import('node:crypto');
 const code=ts.transpileModule(readFileSync(new URL('../src/lib/pipeline/selected-masks.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={},writes=[];
 vm.runInNewContext(code,{exports,Error,require(name){if(name==='node:crypto')return{randomUUID};if(name==='@/lib/media/store/supabase-server')return primaryStore;if(name==='@/lib/media/store/write-server')return{mediaDualWriteEnabled:()=>true,serviceWriteMediaStore:async()=>({put:async(path,_body,options)=>{writes.push(path);assert.equal(options.upsert,false);return{error:null};}})};if(name==='./masks')return{outlinePngFromRegion:()=>new Uint8Array([1])};throw Error(name);}});
 const regions=[{item:{},maskPath:'alice/meal/masks/0.png'},{item:{},maskPath:'alice/meal/masks/2.png'}];
 await exports.uploadSelectedMasks({},regions,2,2);const first=regions.map(r=>r.maskPath);assert.deepEqual(writes,first);assert.match(first[0],/^alice\/meal\/masks\/[a-f0-9-]{36}\/0.png$/);assert.equal(first[0].split('/')[3],first[1].split('/')[3]);
 await exports.uploadSelectedMasks({},regions,2,2);assert.notEqual(regions[0].maskPath,first[0],'a retried SAM attempt may produce different bytes');
 const rebuildId='40000000-0000-4000-8000-000000000001';
 await exports.uploadSelectedMasks({},regions,2,2,rebuildId);
 assert.ok(regions.every(region=>region.maskPath.startsWith(`alice/meal/masks/${rebuildId}/`)));
 const attempt=regions[0].maskPath;
 await exports.uploadSelectedMasks({},regions,2,2,rebuildId);
 assert.ok(regions[0].maskPath.startsWith(`alice/meal/masks/${rebuildId}/`));
 assert.notEqual(regions[0].maskPath,attempt);

});

test('blank endpoint uses the account default; rejected mirror construction is not cached forever',async()=>{
 const f=factory({...settings,R2_ENDPOINT:'   '},true);await assert.rejects(f.serviceWriteMediaStore({}),isDualMediaWriteFailure);assert.equal((await f.serviceWriteMediaStore({})).dual,true);
});
test('already-loaded original mirroring exposes a typed configuration failure',async()=>{
 const f=factory({MEDIA_WRITE_MODE:'dual'});await assert.rejects(f.mirrorLoadedOriginal({},'alice/post/0.jpg',new Uint8Array([1])),error=>isDualMediaWriteFailure(error)&&error.cause.message==='Dual media configuration is incomplete');
});

test('real primary-copy rejects a missing required original and reconciles an existing R2 copy',async()=>{
 const path='10000000-0000-4000-8000-000000000001/meal/0.jpg',body=new Uint8Array([1,2,3]);let puts=0;
 const mirror={async put(){puts++;return{data:null,error:{kind:'exists'}};},async get(){return{data:new Response(body),error:null};}};
 const f=factory({...settings},false,mirror);
 f.primary.download=async()=>({data:null,error:{kind:'missing'}});
 const options={maxBytes:100,signal:new AbortController().signal,required:true};
 await assert.rejects(f.mirrorPrimaryCopy({},path,options),isDualMediaWriteFailure);
 assert.equal(puts,0);
 f.primary.download=async()=>({data:new Blob([body]),error:null});
 await f.mirrorPrimaryCopy({},path,options);assert.equal(puts,1,'create-only conflict reconciles through a real byte read');
});

test('r2-only primary-copy uses metadata HEAD for an existing mirror and never downloads it',async()=>{
 const f=factory({...settings,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'r2'},false,{head:async()=>({data:{bytes:3},error:null}),download:()=>assert.fail('no image download on existence check')});
 f.primary.download=()=>assert.fail('existing R2 object needs no staging read');
 await f.mirrorPrimaryCopy({},'alice/post/0.jpg',{maxBytes:100,signal:new AbortController().signal,required:true});
});

test('configured user views share one process S3 client without a per-user client cache',async()=>{
 const f=factory({...settings});
 const alice=await f.configuredR2MediaStore({kind:'user',userId:'alice'}),bob=await f.configuredR2MediaStore({kind:'user',userId:'bob'});
 assert.equal(alice.principal.userId,'alice');assert.equal(bob.principal.userId,'bob');assert.equal(f.calls.filter(c=>c[0]==='s3').length,1);
});

for(const recorderFails of [false,true])test('staging removal failure keeps typed 503 even when recording fails: '+recorderFails,async()=>{
 const f=factory({...settings,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'r2'},false,{},recorderFails);
 f.primary.remove=async()=>({error:{kind:'failed'}});
 await assert.rejects(f.retirePrimaryCopies({},['alice/stage/0.jpg']),e=>e.status===503&&e.operation==='staging-delete');
 assert.equal(f.calls.filter(c=>c[0]==='record-staging').length,1);
});
test('successful staging retirement clears its exact retry records',async()=>{
 const f=factory({...settings,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'r2'});f.primary.remove=async()=>({error:null});
 await f.retirePrimaryCopies({},['alice/stage/0.jpg']);assert.deepEqual(f.calls,[['clear-staging','alice/stage/0.jpg']]);
});

test('a failed best-effort clear after successful removal resolves even for more than 25 paths',async()=>{
 const f=factory({...settings,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'r2'},false,{},false,true);f.primary.remove=async()=>({error:null});
 const paths=Array.from({length:30},(_,i)=>`alice/stage/${i}.jpg`);await f.retirePrimaryCopies({},paths);
 assert.equal(f.calls[0][0],'clear-staging');assert.equal(f.calls[0].length,31);
});
