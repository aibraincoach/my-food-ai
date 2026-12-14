import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {findPrior} from '../src/lib/pipeline/prior.ts';
function fixture({deleted=false,otherOwner=false,deleteDuringRead=false,names=['Oat milk'],candidateCount=1,readError=false}={}){
 let sourceReads=0,itemReads=0;const paths=[];
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));paths.push(url.pathname);const q=url.searchParams;
  if(url.pathname.endsWith('/rpc/meal_prior_candidates'))return Response.json(Array.from({length:candidateCount},(_,i)=>({post_id:'past'+i,text_score:1,photo_score:1,same_place:null})));
  if(url.pathname.endsWith('/posts')){
   assert.equal(q.get('deleted_at'),'is.null');
   if(q.get('id')==='eq.current')return Response.json({user_id:'owner'});
   sourceReads++;assert.equal(q.get('user_id'),'eq.owner');assert.equal(q.get('status'),'eq.ready');
   if(readError)return Response.json({message:'fixture unavailable'},{status:503});
   return Response.json(deleted||otherOwner||deleteDuringRead&&sourceReads>1?null:{id:q.get('id').slice(3)});
  }
  if(url.pathname.endsWith('/post_items')){
   itemReads++;assert.equal(q.get('select'),'name','no portion, nutrition, mask or corrected quantity is read');assert.equal(q.get('superseded_at'),'is.null');
   return Response.json(names.map(name=>({name})));
  }
  throw Error('Unexpected prior request '+url.pathname);
 }}});
 return{db,counts:()=>({sourceReads,itemReads,paths})};
}
test('an identity correction carries as a name hint without any portion/nutrition copy',async()=>{
 const h=fixture();const result=await findPrior(h.db,'current');assert.match(result.hint,/Oat milk/);assert.match(result.hint,/never assume any earlier quantity/);assert.equal(result.named,undefined);assert.equal(result.nutrition,undefined);assert.equal(h.counts().itemReads,1);
});
test('deleted prior never supplies a hint or even an item read',async()=>{const h=fixture({deleted:true});assert.equal(await findPrior(h.db,'current'),null);assert.equal(h.counts().itemReads,0);});
test('other account never supplies a hint or an item read',async()=>{const h=fixture({otherOwner:true});assert.equal(await findPrior(h.db,'current'),null);assert.equal(h.counts().itemReads,0);});
test('deletion after item selection is checked again before returning a hint',async()=>{const h=fixture({deleteDuringRead:true});assert.equal(await findPrior(h.db,'current'),null);assert.equal(h.counts().sourceReads,2);});
test('removed identities stay removed and user-added identities carry as names only',async()=>{const h=fixture({names:['Oat milk','Banana']});const r=await findPrior(h.db,'current');assert.match(r.hint,/Oat milk; Banana/);assert.doesNotMatch(r.hint,/Cow milk|150 g|calories/);});
test('candidate scan stays bounded to three sources',async()=>{const h=fixture({deleted:true,candidateCount:20});assert.equal(await findPrior(h.db,'current'),null);assert.equal(h.counts().sourceReads,3);});
test('availability I/O failure surfaces instead of reading unverified source items',async()=>{const h=fixture({readError:true});await assert.rejects(findPrior(h.db,'current'),e=>e.status===503);assert.equal(h.counts().itemReads,0);});
test('empty current items never produce a historical hint',async()=>{const h=fixture({names:[]});assert.equal(await findPrior(h.db,'current'),null);});
