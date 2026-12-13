import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {DualMediaWriteFailure} from '../src/lib/media/store/dual-write.ts';
import * as cancellation from '../src/lib/cancellation.ts';

const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222';
function route(error){
 const exports={},db={auth:{getUser:async()=>({data:{user:{id:owner}}})},from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{id:post},error:null})})};
 const dependencies={
  '@/lib/cancellation':cancellation,
  '@/lib/posts/remove-leftovers-photo':{removeLeftoversPhoto(){assert.fail('Attachment POST must not invoke leftovers DELETE');}},
  '@/lib/media/store/dual-write':{DualMediaWriteFailure},
  '@/lib/posts/capture-failure':{CaptureFailureError:class extends Error{}},
  '@/lib/limits/user-cap':{capUser:async()=>null},
  'next/server':{NextResponse:Response,after(){assert.fail('failed attachment must not schedule a wake');}},
  '@/lib/supabase/server':{createClient:async()=>db},
  '@/lib/supabase/admin':{createAdminClient:()=>db},
  '@/lib/posts/items':{isUuid:value=>value===post},
  '@/lib/posts/attach-photo':{attachPostPhoto:async()=>{throw error;},AttachmentStageExpired:class extends Error{},ATTACH_REFUSALS:new Map()},
 };
 const source=readFileSync(new URL('../src/app/api/posts/[id]/media/route.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];},Response,URL,Error});
 return exports.POST(new Request('http://localhost/api/posts/'+post+'/media',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({not_eaten:false,photo:{path:owner+'/'+post+'/0.jpg',width:390,height:390}})}),{params:Promise.resolve({id:post})});
}
for(const [kind,status] of [['exists',409],['failed',503]])test('attachment HTTP preserves '+kind+' media failure as '+status,async()=>{
 const response=await route(new DualMediaWriteFailure('mirror','put',{kind,message:'private backend detail'}));
 assert.equal(response.status,status);assert.deepEqual(await response.json(),{message_code:'unknownFailure'});
});
for(const [code,status] of [['42501',404],['55000',409],['PT409',409],['22023',400]])test('attachment HTTP preserves SQL refusal '+code,async()=>{
 const response=await route(Object.assign(new Error('private SQL detail'),{code}));assert.equal(response.status,status);assert.deepEqual(await response.json(),{message_code:'unknownFailure'});
});
