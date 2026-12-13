import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {dualWriteMediaStore} from '../src/lib/media/store/dual-write.ts';
import * as mediaPaths from '../src/lib/media/paths.ts';
import * as avatar from '../src/lib/profile/avatar-url.ts';
import {ApiError} from '../src/lib/worker/errors.ts';
const owner='10000000-0000-4000-8000-000000000001',old='20000000-0000-4000-8000-000000000001',next='30000000-0000-4000-8000-000000000001';
function load(file,modules,globals={}) {
 const exports={};
 const source=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,Buffer,Blob,Error,crypto:{randomUUID:()=>next},...globals,require(name){assert.ok(name in modules,`Unexpected import ${name}`);return modules[name];}});
 return exports;
}
function fixture({dual=true,failCommit=false,lostAck=false,signedIn=true}={}) {
 const state={mediaId:old,jobs:[],events:[],mirrorFails:true};
 const keys=id=>avatar.AVATAR_VARIANTS.map(v=>avatar.avatarStoragePath(owner,id,v));
 const primary=new Set(keys(old)),mirror=new Set(keys(old));
 function backend(side,objects){return {principal:{kind:'service'},async remove(paths){state.events.push(side);if(side==='mirror'&&state.mirrorFails){state.mirrorFails=false;return {error:{kind:'failed'}};}paths.forEach(p=>objects.delete(p));return {error:null};}};}
 const store=dualWriteMediaStore(backend('primary',primary),backend('mirror',mirror));
 const userStore={...store,async put(path){primary.add(path);mirror.add(path);return {error:null};},async list(){return {data:{entries:[]},error:null};}};
 const client={auth:{getUser:async()=>({data:{user:signedIn?{id:owner}:null}})},async rpc(){assert.fail('ordinary authenticated client must not admit cleanup jobs');},from(table){assert.equal(table,'profiles');const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{avatar_media_id:state.mediaId},error:null}),update(value){state.mediaId=value.avatar_media_id;return q;},then(resolve){return Promise.resolve({error:null}).then(resolve);}};return q;}};
 const admin={async rpc(name,{p_owner_id,p_media_id}){
  assert.equal(p_owner_id,owner,'server binds verified user rather than caller input');
  assert.equal(name,'set_avatar_with_cleanup');
  if(failCommit)return {error:Error('queue unavailable')};
  if(state.mediaId!==null&&state.mediaId!==p_media_id)state.jobs.push({post_id:null,payload:{owner_id:owner,avatar_media_id:state.mediaId}});
  state.mediaId=p_media_id;return {error:lostAck?Error('acknowledgement lost'):null};
 }};
 const writes={mediaDualWriteEnabled:()=>dual,userWriteMediaStore:async()=>userStore,serviceWriteMediaStore:async()=>store};
 const route=load('../src/app/api/profile/avatar/route.ts',{
  '@/lib/media/store/write-server':writes,'next/server':{NextResponse:{json:(body,{status=200}={})=>({body,status})}},
  '@/lib/supabase/server':{createClient:async()=>client},'@/lib/supabase/admin':{createAdminClient:()=>{assert.ok(signedIn);return admin;}},'@/lib/profile/avatar':{...avatar,readAvatarUpload:async b=>b,encodeAvatarWebp:async()=>Buffer.from('webp')},
 });
 const worker=load('../src/lib/worker/jobs/media_cleanup.ts',{
  '@/lib/media/paths':mediaPaths,
  '@/lib/media/store/write-server':writes,'@/lib/profile/avatar-url':avatar,'@/lib/media/photo-variant-paths':{},'@/lib/posts/stored-photo-paths':{},
  '@/lib/posts/items':{isUuid:value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value)},'@/lib/worker/errors':{ApiError,ioError:(message,cause)=>Error(message,{cause})},
 }).default;
 return {state,primary,mirror,keys,route,run:job=>worker(client,job)};
}
for(const action of ['DELETE','POST'])test(`${action} retains exact old avatar cleanup through mirror failure and worker retry`,async()=>{
 const f=fixture();
 const response=action==='DELETE'?await f.route.DELETE():await f.route.POST({formData:async()=>({get:()=>new Blob(['photo'])})});
 assert.equal(response.status,200);assert.equal(f.state.mediaId,action==='DELETE'?null:next);assert.equal(f.state.jobs.length,1);
 const job=f.state.jobs[0];
 await assert.rejects(f.run(job));
 assert.deepEqual(f.state.events,['mirror']);
 assert.ok(f.keys(old).every(p=>f.primary.has(p)),'failed mirror deletion preserves primary retry keys');
 assert.equal(f.state.mediaId,action==='DELETE'?null:next,'cleanup failure never undoes committed profile');
 await f.run(job);
 assert.deepEqual(f.state.events,['mirror','mirror','primary']);
 assert.ok(f.keys(old).every(p=>!f.primary.has(p)&&!f.mirror.has(p)));
 if(action==='POST')assert.ok(f.keys(next).every(p=>f.primary.has(p)&&f.mirror.has(p)),'new avatar remains intact');
});
test('a failed queue transaction leaves the old avatar reference and objects available',async()=>{
 const f=fixture({failCommit:true});assert.equal((await f.route.DELETE()).status,503);assert.equal(f.state.mediaId,old);assert.equal(f.state.jobs.length,0);assert.deepEqual(f.state.events,[]);
});
test('worker refuses live avatar references and malformed owners before storage removal',async()=>{
 const f=fixture();await assert.rejects(f.run({post_id:null,payload:{owner_id:owner,avatar_media_id:old}}),e=>e.status===503);
 await assert.rejects(f.run({post_id:null,payload:{owner_id:'../victim',avatar_media_id:old}}));assert.deepEqual(f.state.events,[]);
});
test('inactive mode retains the direct profile path without queued avatar changes',async()=>{
 const f=fixture({dual:false});f.state.mirrorFails=false;
 assert.equal((await f.route.DELETE()).status,200);assert.equal(f.state.mediaId,null);assert.equal(f.state.jobs.length,0);
});

test('a lost replacement acknowledgement never removes the committed new avatar',async()=>{
 const f=fixture({lostAck:true});
 const response=await f.route.POST({formData:async()=>({get:()=>new Blob(['photo'])})});
 assert.equal(response.status,503);assert.equal(f.state.mediaId,next);assert.equal(f.state.jobs.length,1);
 assert.ok(f.keys(next).every(p=>f.primary.has(p)&&f.mirror.has(p)));assert.deepEqual(f.state.events,[]);
});

for(const action of ['POST','DELETE'])test(action+' refuses signed-out callers before service admission',async()=>{const f=fixture({signedIn:false});assert.equal((await f.route[action]({formData:async()=>{assert.fail('must authenticate first')}})).status,401);assert.equal(f.state.jobs.length,0);assert.equal(f.state.mediaId,old);});

test('overlap cleanup removes the retired384/96/256 set but refuses a current avatar',async()=>{
 const f=fixture();f.state.mirrorFails=false;
 const retired=avatar.AVATAR_STORED_VARIANTS.map(v=>avatar.avatarStoragePath(owner,old,v));
 for(const path of retired){f.primary.add(path);f.mirror.add(path);}
 const job={post_id:null,payload:{owner_id:owner,avatar_media_id:old}};
 await assert.rejects(f.run(job),error=>error.status===503);
 assert.deepEqual(f.state.events,[],'live reference prevents every storage removal');
 f.state.mediaId=next;for(const path of f.keys(next)){f.primary.add(path);f.mirror.add(path);}
 await f.run(job);assert.ok(retired.every(path=>!f.primary.has(path)&&!f.mirror.has(path)));
 assert.ok(f.keys(next).every(path=>f.primary.has(path)&&f.mirror.has(path)),'current avatar survives retired-ID cleanup');
});
