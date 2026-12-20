import test from 'node:test';
import assert from 'node:assert/strict';
import {readPublicFeed} from '../src/lib/social/public-feed.ts';
const P1='11111111-1111-4111-8111-111111111111',P2='22222222-2222-4222-8222-222222222222',P3='33333333-3333-4333-8333-333333333333',S1='44444444-4444-4444-8444-444444444444';
const card=(id,eaten_at,caption,photo)=>({id,eaten_at,caption,visibility:'everyone',handle:'someone',avatar_url:null,photos:[{url:photo,width:null,height:null,not_eaten:false}],items:[]});
function fakeDb({links=[]}={}){
 const cards=new Map([[P1,card(P1,'2026-11-22T10:00:00Z','', 'u1')],[P2,card(P2,'2026-11-22T10:10:00Z','Hot pot','u2')],[P3,card(P3,'2026-11-22T10:20:00Z','Later','u3')],[S1,card(S1,'2026-11-21T09:00:00Z','Solo','u4')]]);
 return {rpc:async(name,args)=>{
  if(name==='public_meal_ids')return{data:[{id:P3,eaten_at:'2026-11-22T10:20:00Z',has_more:false},{id:P2,eaten_at:'2026-11-22T10:10:00Z',has_more:false},{id:P1,eaten_at:'2026-11-22T10:00:00Z',has_more:false},{id:S1,eaten_at:'2026-11-21T09:00:00Z',has_more:false}],error:null};
  if(name==='public_meal_group_links')return{data:links,error:null};
  if(name==='read_public_meals')return{data:args.p_ids.map(id=>cards.get(id)).filter(Boolean),error:null};
  if(name==='read_meal_engagement')return{data:[],error:null};
  throw Error('unexpected rpc '+name);
 }};
}
test('the public feed shows a group once as its first photo post with every photo and food',async()=>{
 const db=fakeDb({links:[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1},{group_id:'g1',post_id:P3,position:2}]});
 const page=await readPublicFeed(db,null);
 assert.deepEqual(page.cards.map(c=>c.id),[P1,S1],'the group appears once, at its first photo; the solo meal stays');
 const group=page.cards[0];
 assert.equal(group.caption,'Hot pot');
 assert.deepEqual(group.photos.map(p=>p.url),['u1','u2','u3']);
 assert.deepEqual(group.group,{id:'g1',postIds:[P1,P2,P3]});
 assert.equal(page.cards[1].group,undefined);
});
test('without group links the public feed is unchanged',async()=>{
 const page=await readPublicFeed(fakeDb());
 assert.deepEqual(page.cards.map(c=>c.id),[P3,P2,P1,S1]);
});
