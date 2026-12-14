import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeReplyCursor,parseReplyBody,parseReplyCursor,readMealEngagement} from '../src/lib/social/engagement.ts';
import {encodeFeedCursor,parseFeedCursor} from '../src/lib/posts/feed-cursor.ts';

test('replies trim text and use the database character limit',()=>{
 assert.equal(parseReplyBody({body:'  Hello  '}),'Hello');
 assert.equal(parseReplyBody({body:'🌿'.repeat(1000)}),'🌿'.repeat(1000));
 for(const value of [null,{}, {body:'   '},{body:'x'.repeat(1001)},{body:'nul\0byte'}]){
  assert.equal(parseReplyBody(value),null);
 }
});

test('one engagement read accepts only requested posts and typed counts',async()=>{
 const id='b1934677-3cf8-469d-9503-03afb7ba962f';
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
 const reply={id:'b1934677-3cf8-469d-9503-03afb7ba962f',created_at:'2026-12-14T18:11:32.123456Z'};
 const cursor=encodeReplyCursor(reply);
 assert.deepEqual(parseReplyCursor(cursor),reply);
 assert.throws(()=>parseFeedCursor(cursor),/Invalid cursor/);
 assert.throws(()=>parseReplyCursor(encodeFeedCursor({id:reply.id,eaten_at:reply.created_at})),/Invalid reply cursor/);
});
