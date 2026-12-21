import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import * as cancellation from '../src/lib/cancellation.ts';
const code=ts.transpileModule(readFileSync(new URL('../src/app/api/meal-groups/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const origin='https://noexcusesfoodapp.tech';
function load({user=true}={}){
 const events=[];const route={};
 const db={auth:{async getUser(){events.push('auth');return{data:{user:user?{id:'11111111-1111-4111-8111-111111111111',is_anonymous:false}:null}};}},rpc(){events.push('rpc');return Promise.resolve({data:{ok:true,action:'none'},error:null});}};
 vm.runInNewContext(code,{exports:route,Request,Response,URL,AbortSignal,require(name){
  if(name==='@/lib/cancellation')return cancellation;
  if(name==='@/lib/supabase/server')return{createClient:async()=>{events.push('createClient');return db;}};
  if(name==='@/lib/auth/redirect-origin')return{authRedirectOrigin:value=>typeof value==='string'&&(value===origin||value==='https://my-food-ai-ten.vercel.app')};
  if(name==='@/lib/posts/items')return{isUuid:value=>/^[0-9a-f-]{36}$/i.test(value)};
  if(name==='@/lib/posts/days')return{validZone:()=> 'UTC'};
  if(name==='@/lib/meal-groups/index')return{groupMeals:async()=>({ok:true,groupId:null}),joinMealGroup:async()=>({ok:true}),removeMealFromGroup:async()=>({ok:true}),splitMealGroup:async()=>({ok:true})};
  if(name==='@/lib/meal-groups/suggest')return{answerGroupQuestion:async()=>true,dayGroupSuggestion:async()=>({ok:true,action:'none'}),dismissGroupSuggestion:async()=>({ok:true}),suggestAfterPhoto:async()=>({ok:true,action:'none'})};
  throw Error(name);
 }});
 return{route,events};
}
const request=(headers={})=>new Request(origin+'/api/meal-groups',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({action:'group',postIds:[]})});
for(const [name,headers] of [['missing Origin',{}],['untrusted Origin',{Origin:'https://evil.invalid'}],['cross-site',{Origin:origin,'Sec-Fetch-Site':'cross-site'}]])
 test('POST /api/meal-groups refuses '+name+' before auth',async()=>{const f=load(),r=await f.route.POST(request(headers));assert.equal(r.status,403);assert.equal(f.events.length,0);});
test('POST /api/meal-groups with a trusted Origin reaches auth',async()=>{const f=load({user:false}),r=await f.route.POST(request({Origin:origin,'Sec-Fetch-Site':'same-origin'}));assert.equal(r.status,401);assert.deepEqual(f.events,['createClient','auth']);});
const getRequest=(query,headers={})=>new Request(origin+'/api/meal-groups?'+query,{method:'GET',headers});
for(const [name,headers] of [['cross-site',{Origin:origin,'Sec-Fetch-Site':'cross-site'}],['untrusted Origin',{Origin:'https://evil.invalid','Sec-Fetch-Site':'same-origin'}]])
 test('GET /api/meal-groups refuses '+name+' before auth',async()=>{const f=load(),r=await f.route.GET(getRequest('postId=11111111-1111-4111-8111-111111111111',headers));assert.equal(r.status,403);assert.equal(f.events.length,0);});
test('GET /api/meal-groups same-origin without Origin reaches auth',async()=>{const f=load({user:false}),r=await f.route.GET(getRequest('postId=11111111-1111-4111-8111-111111111111',{'Sec-Fetch-Site':'same-origin'}));assert.equal(r.status,401);assert.deepEqual(f.events,['createClient','auth']);});
