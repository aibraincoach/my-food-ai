import test from 'node:test';
import assert from 'node:assert/strict';
import {groupSocialCards} from '../src/lib/social/groups.ts';
const P1='11111111-1111-4111-8111-111111111111',P2='22222222-2222-4222-8222-222222222222',P3='33333333-3333-4333-8333-333333333333',S1='44444444-4444-4444-8444-444444444444';
const card=(id,caption,photo)=>({id,example:false,handle:'h',avatar_url:null,eaten_at:'2026-11-22T10:00:00Z',caption,visibility:'everyone',photos:[{url:photo,width:null,height:null,not_eaten:false}],items:[]});
function fakeDb({links=[],members={}}={}){
 return{rpc:async(name,args)=>{
  if(name==='public_meal_group_links')return{data:links,error:null};
  if(name==='read_social_cards')return{data:members[args.p_post_id]?[members[args.p_post_id]]:[],error:null};
  throw Error('unexpected '+name);
 }};
}
test('a social list shows a group once as its first photo card with every photo',async()=>{
 const cards=[card(P3,'Later','u3'),card(P2,'Hot pot','u2'),card(P1,'','u1'),card(S1,'Solo','u4')];
 const links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1},{group_id:'g1',post_id:P3,position:2}];
 const grouped=await groupSocialCards(fakeDb({links}),cards);
 assert.deepEqual(grouped.map(c=>c.id),[P1,S1]);
 assert.equal(grouped[0].caption,'Hot pot');
 assert.deepEqual(grouped[0].photos.map(p=>p.url),['u1','u2','u3']);
 assert.deepEqual(grouped[0].group,{id:'g1',postIds:[P1,P2,P3]});
});
test('a group member off the page is read by post id; a failed group read shows cards separately',async()=>{
 const links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1}];
 const grouped=await groupSocialCards(fakeDb({links,members:{[P2]:card(P2,'Second','u2')}}),[card(P1,'','u1')]);
 assert.deepEqual(grouped[0].photos.map(p=>p.url),['u1','u2']);
 const db={rpc:async()=>({data:null,error:{message:'offline'}})};
 const cards=[card(P1,'','u1'),card(P2,'','u2')];
 assert.deepEqual(await groupSocialCards(db,cards),cards);
});
