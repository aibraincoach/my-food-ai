import test from 'node:test';import assert from 'node:assert/strict';
import {readPublicFeed,readFollowSuggestions,parsePublicCursor} from '../src/lib/social/public-feed.ts';
import {readDiscoverMeals} from '../src/lib/social/discover.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const descriptor=n=>({id:id(n),eaten_at:'2026-12-09T12:00:00Z',has_more:false});
const card=n=>({id:id(n),share_code:'AbCd2345',visibility:'everyone',handle:'public',avatar_url:null,eaten_at:'2026-12-09T12:00:00Z',caption:'Meal',photos:[{url:'/p/photo_v2_1080.webp',width:10,height:10,not_eaten:false}],items:[]});
test('one bounded ID query precedes current public projection and preserves ranking order',async()=>{const calls=[];const page=await readPublicFeed({rpc:async(name,args)=>{calls.push({name,args});return name==='public_meal_ids'?{data:[descriptor(2),descriptor(1)]}:name==='read_public_meals'?{data:[card(1),card(2)]}:{data:[]};}});assert.deepEqual(page.cards.map(c=>c.id),[id(2),id(1)]);assert.deepEqual(calls.map(c=>c.name),['public_meal_ids','public_meal_group_links','read_public_meals','read_meal_engagement']);assert.equal(calls[0].args.p_limit,12);assert.equal(page.next,null);});
test('a meal hidden between selection and projection never returns its old content',async()=>{const page=await readPublicFeed({rpc:async name=>name==='public_meal_ids'?{data:[descriptor(1),descriptor(2)]}:{data:[card(2)]}});assert.deepEqual(page.cards.map(c=>c.id),[id(2)]);assert.doesNotMatch(JSON.stringify(page),new RegExp(id(1)));});
test('pagination progresses at the selected boundary even when all twelve cards became hidden',async()=>{const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1),has_more:true}));const page=await readPublicFeed({rpc:async name=>name==='public_meal_ids'?{data:rows}:{data:[]}});assert.deepEqual(page.cards,[]);assert.deepEqual(parsePublicCursor(page.next),{excluded:rows.map(r=>r.id),before:null});});
test('a page of only non-representative group members reads the next batch and keeps the cursor bounded',async()=>{const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1),has_more:true}));const nextRows=[{...descriptor(13),has_more:false}];let ids=0;const calls=[];const page=await readPublicFeed({rpc:async(name,args)=>{calls.push({name,args});if(name==='public_meal_ids'){ids++;return{data:ids===1?rows:nextRows};}if(name==='public_meal_group_links'){const idsList=args.p_post_ids;const member=idsList.filter(v=>rows.some(r=>r.id===v));return{data:member.length?[{group_id:'g1',post_id:id(99),position:0},...member.map((post_id,i)=>({group_id:'g1',post_id,position:i+1}))]:[]};}if(name==='read_public_meals')return{data:[card(13)]};return{data:[]};}});assert.deepEqual(page.cards.map(c=>c.id),[id(13)]);assert.equal(page.next,null);const idCalls=calls.filter(c=>c.name==='public_meal_ids');assert.equal(idCalls.length,2);assert.equal(idCalls[1].args.p_excluded_ids.length,12,'excluded stays bounded to the first batch');assert.equal(idCalls[1].args.p_before_id,null,'before stays null after the personalized first batch');});
test('invalid cursor never reaches the database and invalid ID descriptors refuse projection',async()=>{let calls=0;await assert.rejects(readPublicFeed({rpc:async()=>{calls++;}},'bad'));assert.equal(calls,0);await assert.rejects(readPublicFeed({rpc:async()=>({data:[{id:'PRIVATE',eaten_at:'bad'}]})}));});
test('an over-broad or hidden public response is refused',async()=>{await assert.rejects(readPublicFeed({rpc:async name=>name==='public_meal_ids'?{data:[descriptor(1)]}:{data:[{...card(1),visibility:'only_me'}]}}));});
test('follow suggestions retain only the approved descriptor, never internal account fields',async()=>{const rows=await readFollowSuggestions({rpc:async(name,args)=>{assert.equal(name,'public_follow_suggestions');assert.equal(args.p_share_code,'AbCd2345');return{data:[{handle:'a',avatar_url:null,photo:card(1).photos[0],user_id:'PRIVATE'}]};}},'AbCd2345');assert.deepEqual(Object.keys(rows[0]).sort(),['avatar_url','handle','last_eaten_at','photo']);assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);});

test('suggestion transport permits bounded six-row overfetch and refuses a seventh',async()=>{const rows=Array.from({length:6},(_,i)=>({handle:'person'+i,avatar_url:null,photo:card(i+1).photos[0],last_eaten_at:'2026-12-09T12:00:00Z'}));assert.equal((await readFollowSuggestions({rpc:async()=>({data:rows})})).length,6);await assert.rejects(readFollowSuggestions({rpc:async()=>({data:[...rows,rows[0]]})}));});

test('Discover selects chronological IDs, projects public cards and enriches engagement', async () => {
  const calls=[];
  const page=await readDiscoverMeals({rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='discover_meal_ids')return {data:[{...descriptor(2),follow_state:'accepted'}]};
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

test('signed-out front page keeps the four-argument ranking call and gets public counts', async () => {
  const calls=[];
  const page=await readPublicFeed({rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='public_meal_ids')return {data:[descriptor(1)]};
    if(name==='read_public_meals')return {data:[card(1)]};
    return {data:[{post_id:id(1),like_count:2,comment_count:1,liked_by_me:false,follow_state:'none'}]};
  }});
  assert.deepEqual(calls,[{
    name:'public_meal_ids',
    args:{p_before_eaten:null,p_before_id:null,p_limit:12,p_excluded_ids:null},
  },{
    name:'public_meal_group_links',args:{p_post_ids:[id(1)]},
  },{
    name:'read_public_meals',args:{p_ids:[id(1)]},
  },{
    name:'read_meal_engagement',args:{p_post_ids:[id(1)]},
  }]);
  assert.equal(page.cards[0].id,id(1));
  assert.equal(page.cards[0].like_count,2);
  assert.equal(page.cards[0].liked_by_me,false);
});

test('Home continuation skips accepted follows and examples, including pages with no eligible cards', async () => {
  const rows=[
    [{...descriptor(4),follow_state:'accepted',has_more:true}],
    [{...descriptor(3),follow_state:null},{...descriptor(2),follow_state:'pending'},{...descriptor(1),follow_state:'accepted'}],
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

test('a pass cap still returns cards already collected in repRows',async()=>{
 const solo=id(1),rep=id(99);
 const rows=Array.from({length:12},(_,i)=>({...descriptor(i+2),has_more:true}));
 let pass=0;
 const page=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids'){pass++;return{data:pass===1?[{id:solo,eaten_at:'2026-12-09T12:30:00Z',has_more:true}]:rows};}
  if(name==='public_meal_group_links'){
   if(args.p_post_ids.includes(solo))return{data:[]};
   return{data:[{group_id:'g',post_id:rep,position:0},...args.p_post_ids.map((post_id,i)=>({group_id:'g',post_id,position:i+1}))]};
  }
  if(name==='read_public_meals')return{data:args.p_ids.filter(pid=>pid!==rep).map(pid=>({...card(1),id:pid}))};
  return{data:[]};
 }});
 assert.equal(pass,10,'non-representative batches should burn passes without dropping solo');
 assert.ok(page.cards.some(c=>c.id===solo),'pass cap must not discard repRows');
 assert.ok(page.next);
});

test('multi-pass accumulation past twelve cards keeps overflow on the next cursor boundary',async()=>{
 const batch1=Array.from({length:10},(_,i)=>({id:id(i+1),eaten_at:`2026-12-09T12:${String(20-i).padStart(2,'0')}:00Z`,has_more:true}));
 const batch2=Array.from({length:6},(_,i)=>({id:id(11+i),eaten_at:`2026-12-09T11:${String(50-i).padStart(2,'0')}:00Z`,has_more:false}));
 let idsCall=0;
 const mk=pid=>({...card(1),id:pid});
 const first=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids'){idsCall++;return{data:idsCall===1?batch1:batch2};}
  if(name==='read_public_meals')return{data:args.p_ids.map(mk)};
  return{data:[]};
 }});
 assert.equal(first.cards.length,12);
 assert.ok(first.next);
 const cur=parsePublicCursor(first.next);
 assert.equal(cur.before.id,id(12));
 const tail=batch2.slice(2);
 const second=await readPublicFeed({rpc:async(name,args)=>{
  if(name==='public_meal_ids')return{data:tail};
  if(name==='read_public_meals')return{data:args.p_ids.map(mk)};
  return{data:[]};
 }},first.next);
 assert.deepEqual(second.cards.map(c=>c.id),tail.map(r=>r.id));
});

test('an empty follow-up batch still returns cards collected on earlier passes',async()=>{
 const solo=id(1);
 const mkCard=pid=>({...card(1),id:pid});
 let pass=0;
 const page=await readPublicFeed({rpc:async(name)=>{
  if(name==='public_meal_ids'){pass++;return{data:pass===1?[{id:solo,eaten_at:'2026-12-09T12:00:00Z',has_more:true}]:[]};}
  if(name==='read_public_meals')return{data:[mkCard(solo)]};
  return{data:[]};
 }});
 assert.deepEqual(page.cards.map(c=>c.id),[solo]);
 assert.equal(page.next,null);
});

test('a pass cap with only non-representative members returns the last cursor instead of null',async()=>{
 const rows=Array.from({length:12},(_,i)=>({...descriptor(i+1),has_more:true}));let calls=0;
 const page=await readPublicFeed({rpc:async(name,args)=>{if(name==='public_meal_ids'){calls++;return{data:rows};}if(name==='public_meal_group_links'){return{data:[{group_id:'g',post_id:id(99),position:0},...args.p_post_ids.map((post_id,i)=>({group_id:'g',post_id,position:i+1}))]};}return{data:[]};}});
 assert.equal(calls,10);assert.ok(page.next,'capped loop must keep a cursor');assert.deepEqual(parsePublicCursor(page.next),{excluded:rows.map(r=>r.id),before:{id:id(12),eaten_at:'2026-12-09T12:00:00Z'}});
});

test('a split group shows once in the public feed when pages split member before representative',async()=>{
 const p1=id(1),p2=id(2),solo=id(3),later=id(4);
 const groupId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const mkCard=pid=>({...card(1),id:pid,eaten_at:'2026-12-09T12:00:00Z'});
 const links=[{group_id:groupId,post_id:p1,position:0},{group_id:groupId,post_id:p2,position:1}];
 let idPages=0;
 const db={rpc:async(name,args)=>{
  if(name==='public_meal_ids'){
   idPages++;
   if(idPages===1)return{data:[{id:p2,eaten_at:'2026-12-09T12:02:00Z',has_more:true},{id:solo,eaten_at:'2026-12-09T12:00:00Z',has_more:true}]};
   return{data:[{id:p1,eaten_at:'2026-12-09T12:01:00Z',has_more:false},{id:later,eaten_at:'2026-12-09T11:00:00Z',has_more:false}]};
  }
  if(name==='public_meal_group_links'){
   if(!args.p_post_ids.some(pid=>pid===p1||pid===p2))return{data:[]};
   return{data:links};
  }
  if(name==='read_public_meals')return{data:args.p_ids.map(mkCard)};
  return{data:[]};
 }};
 const first=await readPublicFeed(db);
 assert.equal(first.cards.some(c=>c.group?.id===groupId),false,'page 1 must not show the group at a non-representative photo');
 assert.deepEqual(first.cards.map(c=>c.id),[solo]);
 assert.ok(first.next);
 const rawNext=JSON.parse(atob(first.next.replace(/-/g,'+').replace(/_/g,'/')));
 assert.equal(rawNext.emittedGroups,undefined,'cursor must not carry emittedGroups');
 const second=await readPublicFeed(db,first.next);
 assert.equal(second.cards.filter(c=>c.group?.id===groupId).length,1,'page 2 shows the group at its first photo');
 assert.equal(second.cards.find(c=>c.group)?.id,p1);
 assert.deepEqual(second.cards.map(c=>c.id),[p1,later]);
});

test('public feed cursors omit emittedGroups and stay within the 2048-byte bound',()=>{
 const excluded=Array.from({length:12},(_,i)=>id(i+1));
 const encoded=btoa(JSON.stringify({excluded,before:{id:excluded[0],eaten_at:'2026-12-09T12:00:00Z'}})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 assert.ok(encoded.length<=2048);
 assert.deepEqual(Object.keys(parsePublicCursor(encoded)).sort(),['before','excluded']);
 const legacy=btoa(JSON.stringify({excluded,before:null,emittedGroups:['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 assert.throws(()=>parsePublicCursor(legacy),/Invalid public cursor/);
});

test('public feed paging past thirty groups never grows emittedGroups in the cursor',async()=>{
 const gid=n=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12,'0')}`;
 let before=null;
 for(let step=0;step<35;step++){
  const base=step*12;
  const db={rpc:async(name,args)=>{
   if(name==='public_meal_ids'){
    const data=Array.from({length:12},(_,i)=>{
     const n=base+i+1;
     return{id:id(n),eaten_at:`2026-12-${String(9-(n%9)).padStart(2,'0')}T12:00:00Z`,has_more:step<34};
    });
    return{data};
   }
   if(name==='public_meal_group_links'){
    return{data:args.p_post_ids.map((post_id,i)=>({group_id:gid(base+i+1),post_id,position:0}))};
   }
   if(name==='read_public_meals')return{data:args.p_ids.map(pid=>({...card(1),id:pid}))};
   return{data:[]};
  }};
  const page=await readPublicFeed(db,before);
  assert.equal(page.cards.length,12,`page ${step} card count`);
  if(step<34){
   assert.ok(page.next);
   assert.ok(page.next.length<=2048);
   assert.doesNotThrow(()=>parsePublicCursor(page.next));
   const raw=JSON.parse(atob(page.next.replace(/-/g,'+').replace(/_/g,'/')));
   assert.equal(raw.emittedGroups,undefined);
   before=page.next;
  }else assert.equal(page.next,null);
 }
});
