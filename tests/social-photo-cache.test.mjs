import * as screenRead from '../src/lib/moderation/photo-screen-read.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
const source=ts.transpileModule(readFileSync(new URL('../src/app/api/social/photo/[file]/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const id='11111111-1111-4111-8111-111111111111';
const mediaId='22222222-2222-4222-8222-222222222222';
const versionedFile=mediaId+'_v2_1080.webp';
for(const mode of ['legacy-position','signed-out','hidden','removed-during-read','read-failure','success'])test(`social photo ${mode} uses the correct browser cache policy`,async()=>{
 const exports={},calls=[];
 vm.runInNewContext(source,{exports,Response,Request,AbortSignal,Uint8Array,process:{env:{SUPABASE_SECRET_KEY:'synthetic-offline'}},require(name){if(name==='next/server')return{after:()=>{}};if(name==='@/lib/moderation/photo-screen-read')return screenRead;if(name==='@/lib/cancellation')return cancellationModule;
  if(name==='@/lib/supabase/server')return{createClient:async()=>({auth:{getUser:async()=>({data:{user:mode==='signed-out'?null:{id}}})}})};
  if(name==='@/lib/supabase/admin')return{createAdminClient:()=>({})};
  if(name==='@/lib/media/photo-access')return{photoForAccess:async(_admin,access)=>{assert.equal(access.mediaId,mediaId);calls.push('permission');return mode==='hidden'||(mode==='removed-during-read'&&calls.includes('bytes'))?null:{storage_path:'fixture/photo.jpg',screen:{mode:'legacy'}};}};
  if(name==='@/lib/posts/stored-photo')return{storedSharpPhoto:async()=>{calls.push('bytes');if(mode==='read-failure')throw Error('unavailable');return new Uint8Array([1,2,3]);}};
  throw Error(name);
 }});
 const file=mode==='legacy-position'?'0':versionedFile;const response=await exports.GET(new Request(`https://fixture.invalid/api/social/photo/${file}`),{params:Promise.resolve({file})});
 assert.equal(response.status,mode==='success'?200:mode==='read-failure'?503:404);
 assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('vary'),'Cookie');
 if(mode!=='success'){assert.equal(await response.text(),'');assert.equal(response.headers.get('etag'),null);}
 if(['legacy-position','signed-out','hidden'].includes(mode))assert.equal(calls.includes('bytes'),false);
});
