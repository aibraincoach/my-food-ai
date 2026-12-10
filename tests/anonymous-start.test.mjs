import test from 'node:test';
import assert from 'node:assert/strict';
import {startAnonymousMeal} from '../src/lib/auth/anonymous-start.ts';
import {readAnonymousSetting} from '../src/lib/auth/anonymous-setting.ts';
function fixture({existing=null,verified={id:'guest',is_anonymous:true},sessionError=null,identityError=null,issueError=null,issuedId='guest'}={}){
 const calls=[];
 return {calls,auth:{getSession:async()=>({data:{session:existing?{user:{id:existing}}:null},error:sessionError}),getUser:async()=>({data:{user:verified},error:identityError}),signInAnonymously:async input=>{calls.push(input);return {data:{user:{id:issuedId},session:{user:{id:issuedId}}},error:issueError};}}};
}
test('new guest must supply configured captcha and verifies actual issued identity',async()=>{
 const f=fixture();assert.equal(await startAnonymousMeal(f.auth,' token ',true),'/first-meal');assert.deepEqual(f.calls,[{options:{captchaToken:'token'}}]);
 for(const [token,configured]of [['',true],['token',false]]){
  const denied=fixture();await assert.rejects(startAnonymousMeal(denied.auth,token,configured),{key:'checkFailure'});assert.equal(denied.calls.length,0);
 }
});
test('verified existing guest/permanent resumes without creating or replacing account',async()=>{
 for(const anonymous of [true,false]){
  const f=fixture({existing:'guest',verified:{id:'guest',is_anonymous:anonymous}});
  assert.equal(await startAnonymousMeal(f.auth,'',false),anonymous?'/?view=mine':'/');assert.equal(f.calls.length,0);
 }
});
test('unverifiable existing identity never creates a substitute guest',async()=>{
 for(const args of [{sessionError:{status:503}},{existing:'original',identityError:{status:503}},{existing:'original',verified:null},{existing:'original',verified:{id:'foreign',is_anonymous:true}}]){
  const f=fixture(args);await assert.rejects(startAnonymousMeal(f.auth,'token',true),{key:'guestStartFailure'});assert.equal(f.calls.length,0);
 }
});
test('new issuance requires verified same anonymous ID and maps rate/captcha errors safely',async()=>{
 for(const args of [{verified:null},{verified:{id:'foreign',is_anonymous:true}},{verified:{id:'guest',is_anonymous:false}},{identityError:{status:503}}]){
  const f=fixture(args);await assert.rejects(startAnonymousMeal(f.auth,'token',true),{key:'guestStartFailure'});assert.equal(f.calls.length,1);
 }
 for(const [issueError,key]of [[{status:429},'tooManyRequests'],[{code:'captcha_failed'},'checkFailure'],[{status:503},'guestStartFailure']]){
  await assert.rejects(startAnonymousMeal(fixture({issueError}).auth,'token',true),{key});
 }
});
test('actual Auth setting is strict boolean; unavailable/malformed settings remain unknown',async()=>{
 for(const value of [true,false]){
  let calls=0;const request=async(url,options)=>{calls++;assert.equal(url,'https://fixture.invalid/auth/v1/settings');assert.equal(options.cache,'no-store');assert.equal(options.headers.apikey,'public-key');return Response.json({external:{anonymous_users:value}});};
  assert.equal(await readAnonymousSetting('https://fixture.invalid/','public-key',request),value);assert.equal(calls,1);
 }
 for(const request of [async()=>Response.json({external:{anonymous_users:'false'}}),async()=>new Response('',{status:503}),async()=>{throw Error('unavailable');}])assert.equal(await readAnonymousSetting('https://fixture.invalid','public-key',request),null);
 assert.equal(await readAnonymousSetting(undefined,'public-key',()=>assert.fail('Missing config cannot fetch')),null);
});
