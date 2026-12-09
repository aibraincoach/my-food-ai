import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseMediaStores} from '../src/lib/media/verified-copy.ts';

const path='owner/meal/0.jpg';
const chooseMediaStore=async(db,path)=>(await chooseMediaStores(db,[path])).get(path);
const certificate={path,sha256:'a'.repeat(64),bytes:10,verified_at:'2026-12-09T00:00:00Z'};
function catalog(data,error=null){
 let reads=0;
 return {get reads(){return reads;},db:{async rpc(name,{p_paths}){
  assert.equal(name,'read_media_r2_copies');assert.deepEqual(p_paths,[path]);reads++;
  return {data:data===null?[]:[data],error};
 }}};
}
test('successful certificate absence alone chooses Supabase',async()=>{
 const f=catalog(null);assert.deepEqual(await chooseMediaStore(f.db,path),{kind:'supabase'});assert.equal(f.reads,1);
});
test('a valid exact-path certificate selects its verified R2 descriptor',async()=>{
 const f=catalog(certificate);assert.deepEqual(await chooseMediaStore(f.db,path),{kind:'r2',copy:certificate});assert.equal(f.reads,1);
});
test('catalog failure is visible and never becomes an absence fallback',async()=>{
 const failure={message:'catalog unavailable'},f=catalog(null,failure);
 await assert.rejects(chooseMediaStore(f.db,path),error=>error.message==='Media copy catalog could not be read.'&&error.cause===failure);assert.equal(f.reads,1);
});
for(const [name,change] of [
 ['different path',{path:'owner/other/0.jpg'}],['malformed hash',{sha256:'bad'}],
 ['negative bytes',{bytes:-1}],['unsafe byte count',{bytes:Number.MAX_SAFE_INTEGER+1}],
 ['fractional bytes',{bytes:1.5}],['invalid timestamp',{verified_at:'invalid'}],
])test('invalid certificate fails visibly: '+name,async()=>{
 const f=catalog({...certificate,...change});await assert.rejects(chooseMediaStore(f.db,path),/Invalid media copy certificate/);assert.equal(f.reads,1);
});
for(const invalid of ['owner/%2f/0.jpg','owner/../0.jpg','/owner/0.jpg','owner//0.jpg','owner\\meal/0.jpg'])test('invalid path is rejected before catalog access: '+invalid,async()=>{
 const f=catalog(certificate);await assert.rejects(chooseMediaStore(f.db,invalid),/Invalid media path/);assert.equal(f.reads,0);
});

test('empty and oversized batches do not query the catalog',async()=>{
 const db={rpc(){throw Error('Unexpected catalog access');}};
 assert.equal((await chooseMediaStores(db,[])).size,0);
 await assert.rejects(chooseMediaStores(db,Array.from({length:1001},(_,i)=>'owner/meal/'+i+'.jpg')),/Too many media paths/);
});
test('malformed batch responses and duplicate certificates fail visibly',async()=>{
 for(const data of [null,{},[certificate,certificate]])await assert.rejects(chooseMediaStores({rpc:async()=>({data,error:null})},[path]),/Invalid media copy/);
});
