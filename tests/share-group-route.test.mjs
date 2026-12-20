import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import * as cancellation from '../src/lib/cancellation.ts';
const compiled=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const groupId='11111111-1111-4111-8111-111111111111';
async function fixture({user='owner',owns=true,detailsError=false,linkError=false,enabled=true,showName=true,id=groupId}={}){
 const events=[],calls=[];
 const db={auth:{async getUser(){events.push('auth');return{data:{user:user==='none'?null:{id:user}},error:null};}},rpc(name,args){events.push(name);calls.push({name,args});if(name==='meal_group_share_details')return Promise.resolve({data:detailsError?null:(owns?{code:'ABCDEFGH',visibility:'everyone',owner:true,caption:'Toast 1',caption_no_name:'Toast 1',food_names:['Toast 1','Toast 2','Toast 3'],food_names_no_name:['Toast 1','Toast 2','Toast 3'],has_photo:true,photo_url:null}:null),error:detailsError?{code:'XX000'}:null});return Promise.resolve({data:null,error:{code:'unexpected'}});}};
 const admin={rpc(name,args){events.push('admin:'+name);calls.push({name,args});return Promise.resolve({data:linkError?null:{enabled,show_name:showName},error:linkError?{code:'XX000'}:null});}};
 const route={};
 vm.runInNewContext(compiled('../src/app/api/meal-groups/[groupId]/share/route.ts'),{exports:route,Request,Response,URL,AbortSignal,require(name){
  if(name==='@/lib/cancellation')return cancellation;
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};
  if(name==='@/lib/supabase/admin')return{createAdminClient(){events.push('service-client');return admin;}};
  if(name==='@/lib/posts/items')return{isUuid:value=>/^[0-9a-f-]{36}$/i.test(value)};
  throw Error(name);
 }});
 return{route,events,calls,params:{params:Promise.resolve({groupId:id})}};
}
test('owner group share status checks ownership before the service-only cipher read and returns 200 (not 503)',async()=>{
 const f=await fixture(),r=await f.route.GET(new Request('http://127.0.0.1/api/meal-groups/'+groupId+'/share'),f.params);
 assert.equal(r.status,200);
 assert.deepEqual(f.events,['auth','meal_group_share_details','service-client','admin:owner_meal_group_link_cipher']);
 assert.equal(f.calls.at(-1).args.p_user_id,'owner');
 assert.deepEqual(await r.json(),{code:'ABCDEFGH',visibility:'everyone',owner:true,caption:'Toast 1',caption_no_name:'Toast 1',food_names:['Toast 1','Toast 2','Toast 3'],food_names_no_name:['Toast 1','Toast 2','Toast 3'],has_photo:true,photo_url:null,sharedByLink:true,showName:true});
});
test('a second signed-in person is refused before any service client or cipher read',async()=>{
 const f=await fixture({user:'other',owns:false}),r=await f.route.GET(new Request('http://127.0.0.1/api/meal-groups/'+groupId+'/share'),f.params);
 assert.equal(r.status,404);
 assert.equal(f.events.includes('service-client'),false);
 assert.equal(f.events.includes('admin:owner_meal_group_link_cipher'),false);
});
test('signed-out is 401, bad id is 404, and link status errors are 503',async()=>{
 const out=await fixture({user:'none'}),bad=await fixture({id:'nope'}),err=await fixture({linkError:true});
 assert.equal((await out.route.GET(new Request('http://127.0.0.1/api/meal-groups/'+groupId+'/share'),out.params)).status,401);
 assert.equal((await bad.route.GET(new Request('http://127.0.0.1/api/meal-groups/nope/share'),bad.params)).status,404);
 assert.equal((await err.route.GET(new Request('http://127.0.0.1/api/meal-groups/'+groupId+'/share'),err.params)).status,503);
});
