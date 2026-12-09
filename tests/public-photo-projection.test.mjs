import test from 'node:test';
import assert from 'node:assert/strict';
import {readPublicMeals} from '../src/lib/social/public-read.ts';
import {readSocialCards} from '../src/lib/social/read.ts';
import {versionedPublicPhotoUrl} from '../src/lib/posts/versioned-public-photo-url.ts';
const id='11111111-1111-4111-8111-111111111111',secret='0123456789abcdef0123456789abcdef';
const legacy=`/p/${id}_${secret}_1080.webp`,current=`/p/${id}_${secret}_v2_1080.webp`;
const card=visibility=>({id,visibility,items:[],photos:[{url:legacy,width:390,height:390,not_eaten:false}]});
test('actual public and social adapters update SQL-produced URLs only for public meals',async()=>{
 const calls=[];const db={rpc:async(name)=>{calls.push(name);return{data:[card('everyone')],error:null};}};
 assert.equal((await readPublicMeals(db,[id]))[0].photos[0].url,current);
 assert.equal((await readSocialCards(db))[0].photos[0].url,current);
 assert.deepEqual(calls,['read_public_meals','read_social_cards']);
 for(const visibility of ['followers','only_me']){
  const rows=await readSocialCards({rpc:async()=>({data:[card(visibility)],error:null})});
  assert.equal(rows[0].photos[0].url,`/api/social/${id}/photo/0`);
  assert.equal(JSON.stringify(rows).includes(secret),false);
  await assert.rejects(()=>readPublicMeals({rpc:async()=>({data:[card(visibility)],error:null})},[id]),/Invalid public meal/);
 }
});
test('URL normalization preserves current, foreign, query and unsupported addresses without granting new routes',()=>{
 for(const url of [current,legacy+'?x=1','https://foreign.invalid'+legacy,legacy.replace('_1080.','_700.'),'/api/social/id/photo/0'])assert.equal(versionedPublicPhotoUrl(url),url);
 assert.equal(versionedPublicPhotoUrl(legacy.replace('_1080.','_640.')),current.replace('_1080.','_640.'));
});
