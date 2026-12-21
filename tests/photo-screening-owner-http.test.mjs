import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {inspectOriginalPhoto,readOrdinaryAdminPhoto} from '../src/lib/admin/photo-inspection.ts';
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

for(const mode of ['safe','mismatched-source','post-read-hold','post-read-role','post-read-path','legacy','poster'])test('ordinary admin original bytes '+mode,async()=>{
 const raw=Uint8Array.of(1,2,3),digest=createHash('sha256').update(raw).digest('hex');let read=false,loads=0,checks=0;
 const db={from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){
  if(table==='profiles')return{data:{role:mode==='post-read-role'&&read?'user':'admin'},error:null};
  assert.equal(table,'post_media');return{data:{storage_path:mode==='post-read-path'&&read?path.replace('0.jpg','1.jpg'):path,posts:{user_id:mode==='poster'?actor:poster}},error:null};
 }};return q;},async rpc(name,args){assert.equal(name,'read_photo_screen');assert.equal(args.p_actor,actor);checks++;
 return{data:mode==='post-read-hold'&&read?null:mode==='legacy'?{mode:'legacy'}:mode==='poster'?{mode:'inspect',generation,sha256:null}:{mode:'screened',generation,sha256:digest},error:null};}};
 const actualPath=mode==='poster'?`${actor}/${post}/0.jpg`:path;
 // Poster fixture uses its own authored path, just as the actual joined row does.
 if(mode==='poster'){const from=db.from.bind(db);db.from=table=>{const q=from(table);const single=q.maybeSingle;q.maybeSingle=async()=>{const result=await single();if(table==='post_media')result.data.storage_path=actualPath;return result;};return q;};}
 const run=()=>readOrdinaryAdminPhoto(db,actor,post,media,actualPath,async()=>{loads++;read=true;return{bytes:mode==='mismatched-source'?Uint8Array.of(9,9,9):raw,type:'image/jpeg'};});
 if(['safe','legacy','poster'].includes(mode)){const result=await run();assert.deepEqual(result.bytes,raw);assert.equal(result.inspection,null);assert.equal(checks,2);}
 else await assert.rejects(run());
 assert.equal(loads,1);
});
const contentSource=ts.transpileModule(readFileSync('src/lib/admin/content.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const mode of ['safe','mismatched-source','post-read-hold'])test('actual readAdminPhoto ordinary-admin branch '+mode,async()=>{
 let downloaded=false,audits=0;const original=Uint8Array.of(1,2,3),digest=createHash('sha256').update(original).digest('hex');
 const db={from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){return{data:table==='profiles'?{role:'admin'}:{storage_path:path,posts:{user_id:poster}},error:null};}};return q;},async rpc(name){
  if(name==='admin_read_photo'){audits++;return{data:{storage_path:path},error:null};}
  assert.equal(name,'read_photo_screen');return{data:mode==='post-read-hold'&&downloaded?null:{mode:'screened',generation,sha256:digest},error:null};
 }};
 const exports={},modules={'server-only':{},'next/server':{after(task){task();}},'./page-audit':{},'next/navigation':{notFound(){throw Error('Unavailable');}},'next-intl/server':{},'./console':{},'./owner':{requireOwner:async()=>({user:{id:actor},role:'admin'})},'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/posts/feed-cursor':{},'@/lib/posts/comment-message':{},'@/i18n/nutrition':{},'@/lib/media/store/read-server':{withR2Reads:async store=>store},'@/lib/media/store/supabase-server':{serviceMediaStore:()=>({get:async()=>{downloaded=true;return{data:new Response(mode==='mismatched-source'?Uint8Array.of(9,9,9):original,{headers:{'content-type':'image/jpeg'}}),error:null};}})},'@/lib/media/photo-limits':{MAX_ORIGINAL_PHOTO_BYTES:20*1024*1024},'./photo-inspection':{inspectOriginalPhoto,readOrdinaryAdminPhoto},'@/lib/moderation/photo-screen-read':{readPhotoScreen:async()=>({mode:'legacy'}),photoScreenIdentity:()=>undefined},'@/lib/posts/feed-photo':{SHARP_FEED_BOXES:{'sharp-v2-320.webp':320}},'@/lib/posts/stored-photo':{storedSharpPhoto:async()=>Buffer.alloc(0)},'@/lib/media/paths':{isOwnedPhotoPath:()=>true},'./content-projection':projection};
 vm.runInNewContext(contentSource,{exports,Uint8Array,process:{env:{SUPABASE_SECRET_KEY:'offline-fixture',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:1'}},require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const run=()=>exports.readAdminPhoto(post,media,new AbortController().signal);
 if(mode==='safe'){const result=await run();assert.deepEqual(result.bytes,original);assert.equal(result.inspection,null);}else await assert.rejects(run());
 assert.equal(audits,1,'Revalidation must not duplicate the audited photo open');assert.equal(downloaded,true);
});

const thumbRouteSource=ts.transpileModule(readFileSync('src/app/api/admin/meals/[id]/photos/[media]/thumb/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const mode of ['ok','denied'])test('admin report thumb route for non-owner admin '+mode,async()=>{
 const exports={},webp=Uint8Array.of(9,8,7);
 const cancellation=await import('../src/lib/cancellation.ts');
 const modules={'@/lib/cancellation':cancellation,'@/lib/admin/api':adminApi,'@/lib/admin/content':{readAdminPhotoThumb:async(id,photo,signal)=>{assert.equal(id,post);assert.equal(photo,media);assert.equal(signal.aborted,false);if(mode==='denied')throw Error('Unavailable');return webp;}}};
 vm.runInNewContext(thumbRouteSource,{exports,Response,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const result=await exports.GET(new Request(origin+'/api/admin/meals/x/photos/y/thumb'),{params:Promise.resolve({id:post,media})});
 assert.equal(result.status,mode==='denied'?404:200);
 if(mode==='ok')assert.equal(result.headers.get('content-type'),'image/webp');
 if(mode==='ok')assert.deepEqual(new Uint8Array(await result.arrayBuffer()),webp);
});
test('readAdminPhotoThumb authorizes via admin_read_photo_thumb and returns stored sharp-v2-320 without original inspection',async()=>{
 let sharp=false,inspected=false;const thumbBytes=Buffer.from([4,5,6]);
 const db={from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){return{data:{storage_path:path,posts:{user_id:poster}},error:null};}};return q;},async rpc(name){assert.equal(name,'admin_read_photo_thumb');return{data:{storage_path:path},error:null};}};
 const exports={},modules={'server-only':{},'next/server':{after(task){task();}},'./page-audit':{},'next/navigation':{notFound(){throw Error('Unavailable');}},'next-intl/server':{},'./console':{},'./owner':{requireOwner:async()=>({user:{id:actor},role:'admin'})},'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/posts/feed-cursor':{},'@/lib/posts/comment-message':{},'@/i18n/nutrition':{},'@/lib/media/store/read-server':{},'@/lib/media/store/supabase-server':{},'@/lib/media/photo-limits':{},'./photo-inspection':{inspectOriginalPhoto:async()=>{inspected=true;throw Error('must not inspect');},readOrdinaryAdminPhoto:async()=>{inspected=true;throw Error('must not read original');}},'@/lib/moderation/photo-screen-read':{readPhotoScreen:async()=>({mode:'legacy'}),photoScreenIdentity:()=>undefined},'@/lib/posts/feed-photo':{SHARP_FEED_BOXES:{'sharp-v2-320.webp':320}},'@/lib/posts/stored-photo':{storedSharpPhoto:async(_db,original,width)=>{assert.equal(original,path);assert.equal(width,320);sharp=true;return thumbBytes;}},'@/lib/media/paths':{isOwnedPhotoPath:(p,u,postId)=>p===path&&u===poster&&postId===post},'./content-projection':projection};
 vm.runInNewContext(contentSource,{exports,Uint8Array,Buffer,process:{env:{SUPABASE_SECRET_KEY:'offline-fixture',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:1'}},require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const result=await exports.readAdminPhotoThumb(post,media,new AbortController().signal);
 assert.deepEqual(result,Uint8Array.from(thumbBytes));assert.equal(sharp,true);assert.equal(inspected,false);
});
