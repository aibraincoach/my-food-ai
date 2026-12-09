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
test('a new verified account uses exactly the chosen normalized handle',async()=>{
 const f=fixture();assert.deepEqual(await ensureInitialProfile(f.db,userId,' chosen_name '),{created:true});
 assert.deepEqual(f.writes,[{id:userId,handle:'chosen_name'}]);
});
test('an existing profile is never replaced, including a callback without pending handle',async()=>{
 const f=fixture({existing:true});assert.deepEqual(await ensureInitialProfile(f.db,userId,undefined),{created:false});assert.equal(f.writes.length,0);
});
test('a chosen handle collision fails visibly without generating or retrying a replacement',async()=>{
 const f=fixture({collisions:1});await assert.rejects(ensureInitialProfile(f.db,userId,'chosen_name'),/That handle is taken/);assert.deepEqual(f.writes,[{id:userId,handle:'chosen_name'}]);
});
for(const handle of [undefined,'','  ','x'.repeat(81),'bad\0handle'])test('invalid chosen handle has no fallback or write',async()=>{
 const f=fixture();await assert.rejects(ensureInitialProfile(f.db,userId,handle),/Enter a handle/);assert.deepEqual(f.writes,[]);
});
test('profile read failure does not attempt a write',async()=>{
 const f=fixture({readError:true});await assert.rejects(ensureInitialProfile(f.db,userId,'chosen_name'));assert.equal(f.writes.length,0);
});
test('a non-collision profile write failure is not retried',async()=>{
 const f=fixture({writeError:true});await assert.rejects(ensureInitialProfile(f.db,userId,'chosen_name'));assert.deepEqual(f.writes,[{id:userId,handle:'chosen_name'}]);
});
