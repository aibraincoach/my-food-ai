import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';

const userId='10000000-0000-4000-8000-000000000001';
function fixture({existing=false,collisions=0,readError=false,writeError=false}={}){
 const writes=[];let reads=0;
 const db={from(table){assert.equal(table,'profiles');return {
  select(columns){assert.equal(columns,'id');return {eq(key,id){assert.equal(key,'id');assert.equal(id,userId);return {async maybeSingle(){reads++;return {data:existing?{id:userId}:null,error:readError?{code:'READ_FAILED'}:null};}};}};},
  async insert(row){writes.push(row);return {error:writeError?{code:'WRITE_FAILED'}:writes.length<=collisions?{code:'23505'}:null};},
 };}};
 return {db,writes,get reads(){return reads;}};
}
test('a new verified account gets an email-independent random handle',async()=>{
 const f=fixture();assert.deepEqual(await ensureInitialProfile(f.db,userId),{created:true});
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].id,userId);assert.match(f.writes[0].handle,/^member_[0-9a-f]{32}$/);assert.deepEqual(Object.keys(f.writes[0]).sort(),['handle','id']);
});
test('an existing profile keeps its handle and is not written',async()=>{
 const f=fixture({existing:true});assert.deepEqual(await ensureInitialProfile(f.db,userId),{created:false});assert.equal(f.writes.length,0);
});
test('a random handle collision creates another random candidate',async()=>{
 const f=fixture({collisions:1});assert.deepEqual(await ensureInitialProfile(f.db,userId),{created:true});assert.equal(f.writes.length,2);assert.notEqual(f.writes[0].handle,f.writes[1].handle);
});
test('three collisions fail visibly without an unbounded retry',async()=>{
 const f=fixture({collisions:3});await assert.rejects(ensureInitialProfile(f.db,userId),/unique initial handle/);assert.equal(f.writes.length,3);
});
test('profile read failure does not attempt a write',async()=>{
 const f=fixture({readError:true});await assert.rejects(ensureInitialProfile(f.db,userId));assert.equal(f.writes.length,0);
});
test('a non-collision profile write failure is not retried',async()=>{
 const f=fixture({writeError:true});await assert.rejects(ensureInitialProfile(f.db,userId));assert.equal(f.writes.length,1);
});
