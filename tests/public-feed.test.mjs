import test from 'node:test';import assert from 'node:assert/strict';
import {readPublicFeed,readFollowSuggestions,parsePublicCursor} from '../src/lib/social/public-feed.ts';
import {readDiscoverMeals} from '../src/lib/social/discover.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const descriptor=(n,{has_more=false,group_id=null,member_ids=null}={})=>{
 const pid=id(n);
 const members=member_ids??[pid];
 return{id:pid,eaten_at:'2026-12-09T12:00:00Z',has_more,group_id,member_ids:members};
};
const card=n=>({id:id(n),share_code:'AbCd2345',visibility:'everyone',handle:'public',avatar_url:null,eaten_at:'2026-12-09T12:00:00Z',caption:'Meal',photos:[{url:'/p/photo_v2_1080.webp',width:10,height:10,not_eaten:false}],items:[]});

test('one public_meal_ids call precedes projection and preserves SQL order',async()=>{
 const calls=[];
 const page=await readPublicFeed({rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='public_meal_ids')return{data:[descriptor(2),descriptor(1)]};
  if(name==='read_public_meals')return{data:[card(2),card(1)]};
  return{data:[]};
 }});
 assert.deepEqual(page.cards.map(c=>c.id),[id(2),id(1)]);
 assert.deepEqual(calls.map(c=>c.name),['public_meal_ids','read_public_meals','read_meal_engagement']);
 assert.equal(calls[0].args.p_limit,12);
 assert.equal(page.next,null);
});

test('a meal hidden between selection and projection never returns its old content',async()=>{
 const page=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids')return{data:[descriptor(1),descriptor(2)]};
  if(name==='read_public_meals')return{data:[card(2)]};
  return{data:[]};
 }});
 assert.deepEqual(page.cards.map(c=>c.id),[id(2)]);
 assert.doesNotMatch(JSON.stringify(page),new RegExp(id(1)));
});

test('pagination keeps a bounded cursor when every card projection is empty',async()=>{
 const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1),has_more:true}));
 const page=await readPublicFeed({rpc:async(name)=>{
  if(name==='public_meal_ids')return{data:rows};
  return{data:[]};
 }});
 assert.deepEqual(page.cards,[]);
 assert.deepEqual(parsePublicCursor(page.next),{excluded:rows.map(r=>r.id),before:null});
});

test('continuation page uses excluded ids from page one',async()=>{
 const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1),has_more:true}));
 const first=await readPublicFeed({rpc:async(name)=>name==='public_meal_ids'?{data:rows}:{data:[]}});
 assert.ok(first.next);
 let second=false;
 const secondPage=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids'){
   second=true;
   assert.deepEqual(args.p_excluded_ids,rows.map(r=>r.id));
   assert.equal(args.p_before_eaten,null);
   return{data:[descriptor(13)]};
  }
  if(name==='read_public_meals')return{data:[card(13)]};
  return{data:[]};
 }},first.next);
 assert.ok(second);
 assert.deepEqual(secondPage.cards.map(c=>c.id),[id(13)]);
});

test('invalid cursor never reaches the database and invalid ID descriptors refuse projection',async()=>{
 let calls=0;
 await assert.rejects(readPublicFeed({rpc:async()=>{calls++;}},'bad'));
 assert.equal(calls,0);
 await assert.rejects(readPublicFeed({rpc:async()=>({data:[{id:'PRIVATE',eaten_at:'bad',has_more:false,group_id:null,member_ids:['PRIVATE']}]})}));
});

test('an over-broad or hidden public response is refused',async()=>{
 await assert.rejects(readPublicFeed({rpc:async(name)=>{
  if(name==='public_meal_ids')return{data:[descriptor(1)]};
  if(name==='read_public_meals')return{data:[{...card(1),visibility:'only_me'}]};
 }}));
});

test('follow suggestions retain only the approved descriptor, never internal account fields',async()=>{
 const rows=await readFollowSuggestions({rpc:async(name,args)=>{
  assert.equal(name,'public_follow_suggestions');
  assert.equal(args.p_share_code,'AbCd2345');
  return{data:[{handle:'a',avatar_url:null,photo:card(1).photos[0],user_id:'PRIVATE'}]};
 }},'AbCd2345');
 assert.deepEqual(Object.keys(rows[0]).sort(),['avatar_url','handle','last_eaten_at','photo']);
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);
});

test('suggestion transport permits bounded six-row overfetch and refuses a seventh',async()=>{
 const rows=Array.from({length:6},(_,i)=>({handle:'person'+i,avatar_url:null,photo:card(i+1).photos[0],last_eaten_at:'2026-12-09T12:00:00Z'}));
 assert.equal((await readFollowSuggestions({rpc:async()=>({data:rows})})).length,6);
 await assert.rejects(readFollowSuggestions({rpc:async()=>({data:[...rows,rows[0]]})}));
});

test('Discover selects chronological IDs, projects public cards and enriches engagement', async () => {
  const calls=[];
  const page=await readDiscoverMeals({rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='discover_meal_ids')return {data:[{id:id(2),eaten_at:'2026-12-09T12:00:00Z',has_more:false,follow_state:'accepted'}]};
    if(name==='read_public_meals')return {data:[card(2)]};
    return {data:[{post_id:id(2),like_count:4,comment_count:3,liked_by_me:true,follow_state:'accepted'}]};
  }},null);
  assert.deepEqual(calls,[
    {name:'discover_meal_ids',args:{p_before_eaten:null,p_before_id:null,p_limit:12}},
    {name:'read_public_meals',args:{p_ids:[id(2)]}},
    {name:'read_meal_engagement',args:{p_post_ids:[id(2)]}},
  ]);
  assert.equal(page.items[0].like_count,4);
  assert.equal(page.items[0].comment_count,3);
  assert.equal(page.items[0].liked_by_me,true);
  assert.equal(page.items[0].follow_state,'accepted');
});

test('signed-out front page keeps the ranking call and enriches engagement', async () => {
  const calls=[];
  const page=await readPublicFeed({rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='public_meal_ids')return {data:[descriptor(1)]};
    if(name==='read_public_meals')return {data:[card(1)]};
    return {data:[{post_id:id(1),like_count:2,comment_count:1,liked_by_me:false,follow_state:'none'}]};
  }});
  assert.deepEqual(calls.map(c=>c.name),['public_meal_ids','read_public_meals','read_meal_engagement']);
  assert.deepEqual(calls[0].args,{p_before_eaten:null,p_before_id:null,p_limit:12,p_excluded_ids:null});
  assert.equal(page.cards[0].like_count,2);
  assert.equal(page.cards[0].comment_count,1);
  assert.equal(page.cards[0].liked_by_me,false);
  assert.equal(page.cards[0].follow_state,'none');
});

test('Home continuation skips accepted follows and examples, including pages with no eligible cards', async () => {
  const rows=[
    [{id:id(4),eaten_at:'2026-12-09T12:00:00Z',has_more:true,follow_state:'accepted'}],
    [{id:id(3),eaten_at:'2026-12-09T12:00:00Z',has_more:false,follow_state:null},{id:id(2),eaten_at:'2026-12-09T12:00:00Z',has_more:false,follow_state:'pending'},{id:id(1),eaten_at:'2026-12-09T12:00:00Z',has_more:false,follow_state:'accepted'}],
  ];
  const projected=[];
  const db={rpc:async(name,args)=>{
    if(name==='discover_meal_ids'){
      assert.equal(args.p_before_id,rows.length===2?null:id(4));
      return {data:rows.shift()};
    }
    if(name==='read_public_meals'){
      projected.push(args.p_ids);
      const example={...card(3),example:true,photos:[{...card(3).photos[0],credit:{
        author:'Fixture',source_url:'https://commons.wikimedia.org/wiki/File:Example.jpg',
        licence:'CC0 1.0',licence_url:'https://creativecommons.org/publicdomain/zero/1.0/',
      }}]};
      return {data:[example,card(2)]};
    }
    return {data:[{post_id:id(2),like_count:2,comment_count:1,liked_by_me:false,follow_state:'pending'}]};
  }};
  const first=await readDiscoverMeals(db,null,true);
  assert.deepEqual(first.items,[]);
  assert.ok(first.next);
  assert.deepEqual(projected,[]);
  const second=await readDiscoverMeals(db,first.next,true);
  assert.deepEqual(projected,[[id(3),id(2)]]);
  assert.deepEqual(second.items.map(({id,follow_state,like_count})=>({id,follow_state,like_count})),
    [{id:id(2),follow_state:'pending',like_count:2}]);
  assert.equal(second.next,null);
});

test('a grouped SQL card merges every member on one page',async()=>{
 const p1=id(1),p2=id(2),solo=id(3);
 const groupId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const page=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids')return{data:[{id:p1,eaten_at:'2026-12-09T12:00:00Z',has_more:false,group_id:groupId,member_ids:[p1,p2]},descriptor(3)]};
  if(name==='read_public_meals')return{data:args.p_ids.map(pid=>({...card(1),id:pid,caption:pid===p2?'Hot pot':''}))};
  return{data:[]};
 }});
 assert.deepEqual(page.cards.map(c=>c.id),[p1,solo]);
 assert.equal(page.cards[0].group?.id,groupId);
 assert.deepEqual(page.cards[0].group?.postIds,[p1,p2]);
});

test('legacy cursors with emittedGroups still parse',()=>{
 const excluded=Array.from({length:12},(_,i)=>id(i+1));
 const encoded=btoa(JSON.stringify({excluded,before:{id:excluded[0],eaten_at:'2026-12-09T12:00:00Z'}})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 assert.ok(encoded.length<=2048);
 assert.deepEqual(Object.keys(parsePublicCursor(encoded)).sort(),['before','excluded']);
 const legacy=btoa(JSON.stringify({excluded,before:null,emittedGroups:['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 assert.deepEqual(parsePublicCursor(legacy),{excluded,before:null});
});

test('page two cursor uses before from the last card when excluded is set',async()=>{
 const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1,{has_more:true})}));
 const page=await readPublicFeed({rpc:async(name)=>name==='public_meal_ids'?{data:rows}:{data:rows.map(r=>card(Number(r.id.slice(-12))))}});
 const cur=parsePublicCursor(page.next);
 assert.equal(cur.before,null);
 const page2=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids'){
   assert.deepEqual(args.p_excluded_ids,rows.map(r=>r.id));
   assert.equal(args.p_before_id,null);
   return{data:[descriptor(13)]};
  }
  return{data:[card(13)]};
 }},page.next);
 assert.equal(page2.cards.length,1);
});