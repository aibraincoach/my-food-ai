import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeReplyCursor,parseReplyBody,parseReplyCursor,readMealEngagement} from '../src/lib/social/engagement.ts';
import {readProfileCards,readSocialCards} from '../src/lib/social/read.ts';
import {encodeFeedCursor,parseFeedCursor} from '../src/lib/posts/feed-cursor.ts';

test('replies trim text and use the database character limit',()=>{
 assert.deepEqual(parseReplyBody({body:'  Hello  '}),{body:'Hello',mediaId:null});
 assert.deepEqual(parseReplyBody({body:'🌿'.repeat(1000)}),{body:'🌿'.repeat(1000),mediaId:null});
 assert.deepEqual(parseReplyBody({body:'On photo',mediaId:'00000000-0000-4000-8000-000000000201'}),{body:'On photo',mediaId:'00000000-0000-4000-8000-000000000201'});
 for(const value of [null,{}, {body:'   '},{body:'x'.repeat(1001)},{body:'nul\0byte'},{body:'x',mediaId:'bad'}]){
  assert.equal(parseReplyBody(value),null);
 }
});

test('one engagement read accepts only requested posts and typed counts',async()=>{
 const id='00000000-0000-4000-8000-000000000201';
 let calls=0;
 const row={post_id:id,like_count:2,comment_count:1,liked_by_me:true,follow_state:'accepted'};
 const db={rpc:async(name,args)=>{
  calls++;
  assert.equal(name,'read_meal_engagement');
  assert.deepEqual(args,{p_post_ids:[id]});
  return {data:[row],error:null};
 }};
 assert.deepEqual((await readMealEngagement(db,[id,id])).get(id),{
  like_count:2,comment_count:1,liked_by_me:true,follow_state:'accepted'
 });
 assert.equal(calls,1);
 await assert.rejects(readMealEngagement({rpc:async()=>({data:[{...row,comment_count:-1}]})},[id]),/Invalid meal engagement/);
});

test('reply cursors preserve timestamp precision and cannot be exchanged with meal cursors',()=>{
 const reply={id:'00000000-0000-4000-8000-000000000201',created_at:'2026-12-14T18:11:32.123456Z'};
 const cursor=encodeReplyCursor(reply);
 assert.deepEqual(parseReplyCursor(cursor),reply);
 assert.throws(()=>parseFeedCursor(cursor),/Invalid cursor/);
 assert.throws(()=>parseReplyCursor(encodeFeedCursor({id:reply.id,eaten_at:reply.created_at})),/Invalid reply cursor/);
});


test('social and profile pages keep a lookahead but enrich only the 20 displayed cards',async()=>{
 const cards=Array.from({length:21},(_,i)=>({id:String(i),visibility:'everyone',photos:[],items:[]}));
 for(const [rpc,read] of [
  ['read_profile_cards',db=>readProfileCards(db,'author')],
  ['read_social_cards',db=>readSocialCards(db,{limit:21})],
 ]){
  let called=false;
  const db={rpc:async(name,args)=>{
   if(name===rpc){
    assert.equal(args.p_limit,21);
    return {data:cards,error:null};
   }
   called=true;
   assert.equal(name,'read_meal_engagement');
   assert.deepEqual(args.p_post_ids,cards.slice(0,20).map(card=>card.id));
   return {data:args.p_post_ids.map(post_id=>({
    post_id,like_count:1,comment_count:2,liked_by_me:false,follow_state:'none',
   })),error:null};
  }};
  const results=await read(db);
  assert.equal(called,true);
  assert.equal(results.length,21);
  assert.equal(results[19].like_count,1);
  assert.equal(results[20].like_count,undefined);
 }
});
