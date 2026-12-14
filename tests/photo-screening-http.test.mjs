import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';import sharp from 'sharp';
import * as screening from '../src/lib/moderation/photo-screen-read.ts';
import * as photoAccess from '../src/lib/media/photo-access.ts';
import * as stored from '../src/lib/posts/stored-photo.ts';
import * as cancellation from '../src/lib/cancellation.ts';
import {photoInputDigest} from '../src/lib/moderation/screened-photo.ts';
import {LINK_HEADERS,linkFailure} from '../src/lib/sharing/capability.ts';
const owner='10000000-0000-4000-8000-000000000001',post='20000000-0000-4000-8000-000000000001',media='30000000-0000-4000-8000-000000000001',generation='40000000-0000-4000-8000-000000000001',secret='a'.repeat(32),path=`${owner}/${post}/0.jpg`;
const source=await sharp({create:{width:16,height:16,channels:3,background:'#75a934'}}).jpeg().toBuffer(),changed=await sharp({create:{width:16,height:16,channels:3,background:'#f22'}}).jpeg().toBuffer();
const digest=photoInputDigest(source);
const cases={public:['src/app/p/[file]/route.ts',{file:`${media}_${secret}_v2_640.webp`}],social:['src/app/api/social/[id]/photo/[position]/route.ts',{id:post,position:'0'}],link:['src/app/s/[secret]/photo/[position]/route.ts',{secret:'a'.repeat(22),position:'0'}],og:['src/app/s/[secret]/og.jpg/route.ts',{secret:'a'.repeat(22)}]};
for(const [kind,[file,params]]of Object.entries(cases))for(const mode of ['safe','held','missing-digest','changed','replaced',...(['link','og'].includes(kind)?['revoked']:[])])test(`${kind} screened HTTP: ${mode}`,async()=>{
 const oldFetch=globalThis.fetch,saved=Object.fromEntries(['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SECRET_KEY'].map(k=>[k,process.env[k]]));
 process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:1';process.env.SUPABASE_SECRET_KEY='offline-screening';let reads=0,checks=0,capChecks=0;
 const db={auth:{getUser:async()=>({data:{user:{id:owner}}})},from(){const q={select(){return q;},eq(){return q;},order(){return q;},range(){return q;},async maybeSingle(){return{data:{id:media,post_id:post,storage_path:path,kind:'photo',photo_secret:secret,posts:{visibility:'everyone',deleted_at:null}},error:null};}};return q;},async rpc(name,args){if(name==='can_view_post')return{data:true,error:null};assert.equal(name,'read_photo_screen');assert.equal(args.p_post_id,post);assert.equal(args.p_media_id,media);checks++;return{data:mode==='held'||(mode==='changed'&&checks>1)?null:{mode:'screened',generation,sha256:mode==='missing-digest'?null:digest},error:null};}};
 globalThis.fetch=async(input)=>{const url=new URL(input);assert.equal(url.origin,'http://127.0.0.1:1');assert.ok(url.pathname.endsWith('/'+path),'screened serving must not read a derivative');reads++;return new Response(mode==='replaced'?changed:source);};
 const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 const modules={'next/server':{after:()=>{}},'@/lib/moderation/photo-screen-read':screening,'@/lib/media/photo-access':photoAccess,'@/lib/posts/stored-photo':stored,'@/lib/cancellation':cancellation,'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/sharing/link-read':{readLinkMeal:async()=>{capChecks++;return mode==='revoked'&&capChecks>1?{status:404}:{status:200,db,meal:{id:post,photos:[{media_id:media}]}};}},'@/lib/sharing/capability':{LINK_HEADERS,linkFailure},sharp:{default:sharp}};
 try{
  vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];},Request,Response,URL,Uint8Array,process,Buffer});
  const url=kind==='public'?`https://app.invalid/p/${params.file}`:'https://app.invalid/photo';
  const response=await exports.GET(new Request(url),{params:Promise.resolve(params)});
  assert.equal(response.status,mode==='safe'?200:['held','changed','revoked'].includes(mode)?404:503);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(reads,['held','missing-digest'].includes(mode)?0:1);
  if(mode==='safe'){assert.equal(checks,2);const bytes=Buffer.from(await response.arrayBuffer());assert.equal((await sharp(bytes).metadata()).format,kind==='og'?'jpeg':'webp');}
  else assert.ok(!response.headers.get('content-type')?.startsWith('image/'));
 }finally{globalThis.fetch=oldFetch;for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
