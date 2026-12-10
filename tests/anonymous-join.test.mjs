import test from 'node:test';
import assert from 'node:assert/strict';
import {beginAnonymousJoin,completeJoinedPlaceholder} from '../src/lib/auth/anonymous-join.ts';

const id='10000000-0000-4000-8000-000000000001';
test('guest email linking keeps the verified id and sends no password or signup request',async()=>{
 const calls=[];const db={auth:{getUser:async()=>({data:{user:{id,is_anonymous:true}},error:null}),updateUser:async(...args)=>{calls.push(args);return {data:{user:{id}},error:null};},signUp:()=>assert.fail('Second account creation')}};
 assert.deepEqual(await beginAnonymousJoin(db,'a@example.com',' chosen ','https://app.test/auth/callback'),{ok:true,userId:id});
 assert.deepEqual(calls,[[{email:'a@example.com',data:{pending_handle:'chosen'}},{emailRedirectTo:'https://app.test/auth/callback'}]]);
});
test('email linking refuses absent, joined or unverifiable identity before any update',async()=>{
 for(const [user,error] of [[null,null],[{id,is_anonymous:false},null],[{id},null],[{id,is_anonymous:true},{code:'bad'}]]){
  const db={auth:{getUser:async()=>({data:{user},error}),updateUser:()=>assert.fail('Unverified update')}};
  assert.deepEqual(await beginAnonymousJoin(db,'a@example.com','chosen','https://app.test/auth/callback'),{ok:false,reason:'identity'});
 }
});
test('email linking refuses an unexpected returned identity and hides transport details',async()=>{
 for(const updateUser of [async()=>({data:{user:{id:'other'}},error:null}),async()=>{throw Error('PRIVATE');}]){
  assert.deepEqual(await beginAnonymousJoin({auth:{getUser:async()=>({data:{user:{id,is_anonymous:true}},error:null}),updateUser}},'a@example.com','chosen','https://app.test/auth/callback'),{ok:false,reason:'unavailable'});
 }
});
function profileFixture({user={id,is_anonymous:false,email_confirmed_at:'2026-12-10T00:00:00Z'},identityError=null,row={id,handle:null},writeError=null,lostAck=false}={}){
 const calls=[];let profile=row;const db={auth:{admin:{getUserById:async key=>{assert.equal(key,id);return {data:{user},error:identityError};}}},from(table){assert.equal(table,'profiles');return {
  update(value){calls.push(['update',value]);return {eq(key,valueId){assert.equal(key,'id');assert.equal(valueId,id);return {is(key,valueNull){assert.equal(key,'handle');assert.equal(valueNull,null);return {select(columns){assert.equal(columns,'id,handle');return {async maybeSingle(){if(writeError)return {data:null,error:writeError};if(profile?.handle!==null)return {data:null,error:null};profile={...profile,...value};return {data:lostAck?null:profile,error:null};}};}};}};}};},
  select(){return {eq(){return {maybeSingle:async()=>({data:profile,error:null})};}};},
 };}};return {db,calls,get profile(){return profile;}};
}
test('verified converted placeholder gets only the normalized chosen handle',async()=>{
 const f=profileFixture();assert.deepEqual(await completeJoinedPlaceholder(f.db,id,' chosen '),{ok:true,userId:id});assert.deepEqual(f.profile,{id,handle:'chosen'});assert.deepEqual(f.calls,[['update',{handle:'chosen'}]]);
});
test('guest, unconfirmed, missing and mismatched Auth users cannot complete a placeholder',async()=>{
 for(const user of [{id,is_anonymous:true,email_confirmed_at:'now'},{id,is_anonymous:false},{id:'other',is_anonymous:false,email_confirmed_at:'now'},null]){
  const f=profileFixture({user});assert.deepEqual(await completeJoinedPlaceholder(f.db,id,'chosen'),{ok:false,reason:'identity'});assert.equal(f.calls.length,0);
 }
});
test('existing joined handle is never overwritten and is not accepted as a different chosen handle',async()=>{
 const f=profileFixture({row:{id,handle:'existing'}});assert.deepEqual(await completeJoinedPlaceholder(f.db,id,'chosen'),{ok:false,reason:'unavailable'});assert.equal(f.profile.handle,'existing');
});
test('same-handle replay and lost acknowledgement reconcile without another profile',async()=>{
 for(const args of [{row:{id,handle:'chosen'}},{lostAck:true}]){const f=profileFixture(args);assert.deepEqual(await completeJoinedPlaceholder(f.db,id,'chosen'),{ok:true,userId:id});assert.equal(f.profile.handle,'chosen');}
});
test('handle uniqueness failure is visible without a generated replacement',async()=>{
 const f=profileFixture({writeError:{code:'23505',message:'PRIVATE'}});assert.deepEqual(await completeJoinedPlaceholder(f.db,id,'chosen'),{ok:false,reason:'taken'});assert.equal(f.profile.handle,null);assert.equal(f.calls.length,1);
});
test('invalid handles do not read identity or write',async()=>{
 for(const handle of ['', ' ', 'x'.repeat(81), 'bad\0handle']){
  assert.deepEqual(await beginAnonymousJoin({},'a@example.com',handle,'https://app.test/auth/callback'),{ok:false,reason:'handle'});
  assert.deepEqual(await completeJoinedPlaceholder({},id,handle),{ok:false,reason:'handle'});
 }
});
