import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {inspectOriginalPhoto} from '../src/lib/admin/photo-inspection.ts';
import {readPhotoDecision} from '../src/lib/admin/photo-decision-body.ts';
import * as adminApi from '../src/lib/admin/api.ts';
import * as projection from '../src/lib/admin/content-projection.ts';
const actor='10000000-0000-4000-8000-000000000001',poster='20000000-0000-4000-8000-000000000001',post='30000000-0000-4000-8000-000000000001',media='40000000-0000-4000-8000-000000000001',generation='50000000-0000-4000-8000-000000000001',receipt='60000000-0000-4000-8000-000000000001',path=`${poster}/${post}/0.jpg`;
function inspectionFixture(mode='valid'){
 const raw=Uint8Array.of(1,2,3),writes=[];let checks=0,paths=0,loads=0;
 const db={from(){const q={select(){return q;},eq(){return q;},async maybeSingle(){paths++;return{data:{storage_path:mode==='path-changed'&&paths>1?path.replace('0.jpg','1.jpg'):path,posts:{user_id:poster}},error:null};}};return q;},async rpc(name,args){
  if(name==='read_photo_screen'){checks++;return{data:mode==='legacy'?{mode:'legacy'}:{mode:'inspect',generation:mode==='generation-changed'&&checks>1?receipt:generation,sha256:null},error:null};}
  assert.equal(name,'record_photo_inspection');writes.push(args);raw.fill(9);return{data:mode==='refused'?null:receipt,error:null};
 }};
 return{db,writes,run:()=>inspectOriginalPhoto(db,actor,post,media,path,async()=>{loads++;return{bytes:raw,type:'image/jpeg'};}),get loads(){return loads;}};
}
test('owner receipt hashes the same owned original buffer returned, not model metadata or a later reread',async()=>{
 const f=inspectionFixture(),result=await f.run();assert.deepEqual(result.bytes,Uint8Array.of(1,2,3));
 assert.equal(f.loads,1);assert.equal(f.writes.length,1);assert.equal(result.inspection.id,receipt);
 assert.equal(f.writes[0].p_generation,generation);assert.equal(f.writes[0].p_sha256,createHash('sha256').update(result.bytes).digest('hex'));
});
for(const mode of ['generation-changed','path-changed','refused'])test(`owner inspection refuses ${mode} instead of issuing a receipt`,async()=>{
 const f=inspectionFixture(mode);await assert.rejects(f.run());assert.equal(f.writes.length,mode==='refused'?1:0);
});
test('historical legacy owner image is not silently given screening approval',async()=>{const f=inspectionFixture('legacy'),result=await f.run();assert.equal(result.inspection,null);assert.equal(f.writes.length,0);});
const origin='https://noexcusesfoodapp.tech';
const request=(value,headers={})=>new Request(origin+'/api/admin/screening',{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(value)});
for(const value of [{action:['release'],inspectionId:receipt},{action:'release',inspectionId:receipt,p_actor:actor},{action:'release',inspectionId:'bad'},null])test('decision body rejects untrusted fields/types '+JSON.stringify(value),async()=>{await assert.rejects(readPhotoDecision(request(value),new AbortController().signal));});
test('decision body enforces trusted origin, byte bound and cancellation',async()=>{
 await assert.rejects(readPhotoDecision(request({action:'release',inspectionId:receipt},{origin:'https://evil.invalid'}),new AbortController().signal));
 await assert.rejects(readPhotoDecision(request({action:'release',inspectionId:receipt},{'sec-fetch-site':'cross-site'}),new AbortController().signal));
 await assert.rejects(readPhotoDecision(request({action:'release',inspectionId:receipt,padding:'x'.repeat(4096)}),new AbortController().signal),/limit/);
 let cancelled=false;const controller=new AbortController(),body=new ReadableStream({cancel(){cancelled=true;}});
 const slow=new Request(origin,{method:'POST',headers:{origin},body,duplex:'half'});const pending=readPhotoDecision(slow,controller.signal);controller.abort();await assert.rejects(pending);assert.equal(cancelled,true);
});
const source=ts.transpileModule(readFileSync('src/app/api/admin/meals/[id]/photos/[media]/screening/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const mode of ['release','remove','admin','stale','csrf'])test('actual decision route '+mode,async()=>{
 const writes=[],exports={};
 const modules={'@/lib/admin/api':adminApi,'@/lib/admin/owner':{requireConsoleOwner:async()=>{if(mode==='admin')throw Error('Unavailable');return{user:{id:actor}};}},'@/lib/supabase/admin':{createAdminClient:()=>({rpc:async(name,args)=>{writes.push({name,args});return{data:mode!=='stale',error:null};}})},'@/lib/admin/content-projection':projection,'@/lib/admin/photo-decision-body':{readPhotoDecision}};
 vm.runInNewContext(source,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const action=mode==='remove'?'remove':'release',response=await exports.POST(request({action,inspectionId:receipt},mode==='csrf'?{origin:'https://evil.invalid'}:{}),{params:Promise.resolve({id:post,media})});
 assert.equal(response.status,['release','remove'].includes(mode)?200:404);assert.match(response.headers.get('cache-control'),/no-store/);
 assert.equal(writes.length,['admin','csrf'].includes(mode)?0:1);
 if(writes.length)assert.deepEqual(JSON.parse(JSON.stringify(writes[0])),{name:'decide_photo_screen',args:{p_actor:actor,p_post:post,p_media:media,p_inspection:receipt,p_action:action}});
});
const photoRouteSource=ts.transpileModule(readFileSync('src/app/api/admin/meals/[id]/photos/[media]/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const mode of ['receipt','legacy','denied'])test('original photo route private response '+mode,async()=>{
 const exports={},digest=createHash('sha256').update(Uint8Array.of(1,2,3)).digest('hex');
 const cancellation=await import('../src/lib/cancellation.ts');
 const modules={'@/lib/cancellation':cancellation,'@/lib/admin/api':adminApi,'@/lib/admin/content':{readAdminPhoto:async(id,photo,signal)=>{assert.equal(id,post);assert.equal(photo,media);assert.equal(signal.aborted,false);if(mode==='denied')throw Error('Unavailable');return{bytes:Uint8Array.of(1,2,3),type:'image/jpeg',inspection:mode==='receipt'?{id:receipt,generation,sha256:digest}:null};}}};
 vm.runInNewContext(photoRouteSource,{exports,Response,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const result=await exports.GET(new Request(origin+'/api/admin/photo'),{params:Promise.resolve({id:post,media})});
 assert.equal(result.status,mode==='denied'?404:200);assert.equal(result.headers.get('cache-control'),'private, no-store');
 assert.equal(result.headers.get('X-MFA-Photo-Inspection'),mode==='receipt'?receipt:null);
 assert.equal(result.headers.get('X-MFA-Photo-Generation'),mode==='receipt'?generation:null);
 assert.equal(result.headers.get('X-MFA-Photo-SHA256'),mode==='receipt'?digest:null);
 if(mode!=='denied'){assert.equal(result.headers.get('content-type'),'image/jpeg');assert.deepEqual(new Uint8Array(await result.arrayBuffer()),Uint8Array.of(1,2,3));}
});
