import test from 'node:test';
import assert from 'node:assert/strict';
import {getProfileGrid} from '../src/lib/posts/grid.ts';
import {sumNutrition,nutritionGaps} from '../src/lib/nutrition/totals.ts';
const owner='10000000-0000-4000-8000-000000000001',photoPost='20000000-0000-4000-8000-000000000001',photoId='30000000-0000-4000-8000-000000000001';
const eaten='2026-10-31T08:00:00Z';
const nutrition=(id,calories)=>({post_item_id:id,calories,protein_g:calories===null?null:10,carbs_g:calories===null?null:20,fat_g:calories===null?null:5,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:null});
function fixture({signFails=false}={}){
 const calls=[];const posts=[{id:'meal',caption:'breakfast',status:'ready',eaten_at:eaten,post_media:[{kind:'card',position:0,storage_path:'old-card.png'}]},{id:'drink',caption:'water',status:'ready',eaten_at:eaten,post_media:[{kind:'card',position:0,storage_path:'old-drink-card.png'}]},{id:photoPost,caption:'plate',status:'ready',eaten_at:eaten,post_media:[{kind:'card',position:0,storage_path:'old-first-card.png'},{id:photoId,kind:'photo',position:1,storage_path:'owner/photo/1.jpg'}]}];
 if(signFails)posts.find(p=>p.id===photoPost).post_media.find(p=>p.kind==='photo').id='invalid';
 for(const post of posts)post.created_at='2026-10-31T07:00:00Z';
 const items=[{id:'known',post_id:'meal',name:'toast',portion_grams:60},{id:'unknown',post_id:'meal',name:'coffee',portion_grams:240},{id:'water',post_id:'drink',name:'Water',portion_grams:null},{id:'photo-item',post_id:photoPost,name:'rice',portion_grams:100}];
 const rows=[nutrition('known',257.6),nutrition('unknown',null),nutrition('water',0),nutrition('photo-item',130)];
 const db={
  from(table){
   const filters=[];let offset=0,upper=199,columns='';
   const chain={
    select(value){columns=value;return chain},is(k,v){filters.push([k,v]);return chain},eq(k,v){filters.push([k,v]);return chain},order(){return chain},
    limit(n){upper=n-1;return chain},in(k,v){filters.push([k,v]);return chain},range(a,b){offset=a;upper=b;return chain},
    then(resolve){
     calls.push({table,filters,columns});
     const result=table==='posts'?posts:table==='current_post_items'?items.filter(x=>filters.find(([k])=>k==='post_id')[1].includes(x.post_id)):table==='item_nutrition'?rows.filter(x=>filters.find(([k])=>k==='post_item_id')[1].includes(x.post_item_id)):table==='intake_logs'?[{post_id:'drink'}]:[];
     return Promise.resolve({data:result.slice(offset,upper+1),error:null}).then(resolve);
    }
   };
   return chain;
  },
  storage:{from(){return {
   async createSignedUrls(paths){calls.push({sign:paths});return signFails?{data:null,error:{message:'down'}}:{data:paths.map(path=>({path,signedUrl:'signed:'+path,error:null})),error:null};}
  };}}
 };
 return {db,calls};
}
test('caption-only grid uses current known nutrition and identifies omissions, never old card pixels',async()=>{
 const {db,calls}=fixture();const {posts}=await getProfileGrid(db,owner);const meal=posts.find(p=>p.id==='meal');
 assert.equal(meal.photoUrl,null);assert.equal(meal.calories,257.6);assert.deepEqual(new Set(nutritionGaps(sumNutrition(meal.items)).map(gap=>gap.name)),new Set(['coffee']));
 assert.ok(sumNutrition(meal.items).missing.fibre_g.includes('toast'));
 assert.equal(meal.items.length,2);assert.equal(posts.find(p=>p.id==='drink').isDrink,true);
 assert.equal(posts.find(p=>p.id===photoPost).photoUrl,`/api/media/feed/${owner}/${photoPost}/${photoId}/sharp-v2-1080.webp`);
 assert.ok(!calls.some(c=>c.sign));
 assert.equal(calls.filter(c=>c.table==='current_post_items').length,1);assert.equal(calls.filter(c=>c.table==='item_nutrition').length,1);assert.equal(calls.filter(c=>c.table==='intake_logs').length,1);
 assert.deepEqual(calls.find(c=>c.table==='posts').filters,[['deleted_at',null],['user_id',owner]]);
});
test('missing media identity uses current nutrition fallback instead of old generated card',async()=>{
 const {db}=fixture({signFails:true});const {posts}=await getProfileGrid(db,owner);const post=posts.find(p=>p.id===photoPost);assert.equal(post.photoUrl,null);assert.equal(post.calories,130);assert.equal(sumNutrition(post.items).calories,130);
});

test('complete Profile rows retain their stored created time for the readiness window cutoff',async()=>{
 const {db,calls}=fixture();const {posts}=await getProfileGrid(db,owner);
 assert.ok(calls.find(call=>call.table==='posts').columns.includes('created_at'));
 assert.ok(posts.every(post=>post.created_at==='2026-10-31T07:00:00Z'));
});
