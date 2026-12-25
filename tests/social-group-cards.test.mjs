import test from 'node:test';
import assert from 'node:assert/strict';
import {groupSocialCards} from '../src/lib/social/groups.ts';
import {readProfileCardPage,readSocialCardPage,readSocialCards} from '../src/lib/social/read.ts';
const P1='11111111-1111-4111-8111-111111111111',P2='22222222-2222-4222-8222-222222222222',P3='33333333-3333-4333-8333-333333333333',S1='44444444-4444-4444-8444-444444444444';
const card=(id,caption,photo)=>({id,example:false,handle:'h',avatar_url:null,eaten_at:'2026-11-22T10:00:00Z',caption,visibility:'everyone',photos:[{url:photo,width:null,height:null,not_eaten:false}],items:[]});
function socialCardRpc(name,args,members){
 if(name==='read_social_cards_for_posts')return{data:(args.p_post_ids??[]).map(id=>members[id]).filter(Boolean),error:null};
 if(name==='read_social_cards')return{data:members[args.p_post_id]?[members[args.p_post_id]]:[],error:null};
 return null;
}
function fakeDb({links=[],members={}}={}){
 return{rpc:async(name,args)=>{
  if(name==='public_meal_group_links')return{data:links,error:null};
  const batch=socialCardRpc(name,args,members);if(batch)return batch;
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

test('social list pagination reads past raw pages made only of group members and returns a full lookahead',async()=>{
 const P4='55555555-5555-4555-8555-555555555555';
 const all=new Map([[P1,card(P1,'','u1')],[P2,card(P2,'','u2')],[P3,card(P3,'','u3')],[P4,card(P4,'Solo','u4')]]);
 const links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1},{group_id:'g1',post_id:P3,position:2}];
 const calls=[];
 const db={rpc:async(name,args)=>{
  if(name==='public_meal_group_links'){const touched=links.some(l=>args.p_post_ids.includes(l.post_id));return{data:touched?links:[],error:null};}
  if(name==='read_social_cards_for_posts')return{data:(args.p_post_ids??[]).flatMap(id=>all.get(id)?[{...all.get(id)}]:[]),error:null};
  if(name==='read_social_cards'){
   calls.push(args);
   if(args.p_post_id)return{data:all.get(args.p_post_id)?[all.get(args.p_post_id)]:[],error:null};
   // First raw batch: only non-representative members of the group; second: the rep and a solo meal.
   return{data:(args.p_before_id?[all.get(P1),all.get(P4)]:[all.get(P2),all.get(P3)]).map(c=>({...c})),error:null};
  }
  if(name==='read_meal_engagement')return{data:[],error:null};
  throw Error('unexpected '+name);
 }};
 const rows=await readSocialCards(db,{limit:2});
 assert.deepEqual(rows.map(c=>c.id),[P1,P4],'older meals after a member-only page are not dropped');
 assert.equal(calls[0].p_limit,2);assert.equal(calls.filter(c=>c.p_before_id).length,1,'the second batch continues from the last raw member');
});

test('social and profile pages return the last raw row cursor when the 20-pass cap stops them early',async()=>{
 // 22 full batches of 21 rows: after the first batch only non-representative group
 // members remain, so the 20-pass cap stops the page with 2 cards and rows left over.
 // The cursor must continue from the last raw row scanned instead of ending the list.
 const ids=Array.from({length:462},(_,i)=>String(i).padStart(8,'0')+'-0000-4000-8000-000000000000');
 const rows=ids.map((id,i)=>({...card(id,'','u'+i),eaten_at:new Date(Date.UTC(2026,10,22,12,0,0)-i*60000).toISOString()}));
 const links=[];
 for(let i=2;i<ids.length;i++)links.push({group_id:'g'+i,post_id:ids[1],position:0},{group_id:'g'+i,post_id:ids[i],position:1});
 for(const [name,read] of [
  ['social',db=>readSocialCardPage(db)],
  ['profile',db=>readProfileCardPage(db,'h')],
 ]){
  const calls=[];
  const db={rpc:async(rpcName,args)=>{
   if(rpcName==='public_meal_group_links'){const groups=new Set(links.filter(l=>args.p_post_ids.includes(l.post_id)).map(l=>l.group_id));return{data:links.filter(l=>groups.has(l.group_id)),error:null};}
   if(rpcName==='read_meal_engagement')return{data:[],error:null};
   if(rpcName==='read_social_cards_for_posts')return{data:(args.p_post_ids??[]).flatMap(pid=>{const found=rows.find(r=>r.id===pid);return found?[{...found}]:[];}),error:null};
   if(rpcName==='read_social_cards'||rpcName==='read_profile_cards'){
    calls.push(args);
    if(args.p_post_id){const found=rows.find(r=>r.id===args.p_post_id);return{data:found?[{...found}]:[],error:null};}
    const start=args.p_before_id?ids.indexOf(args.p_before_id)+1:0;
    return{data:rows.slice(start,start+args.p_limit).map(r=>({...r})),error:null};
   }
   throw Error('unexpected '+rpcName);
  }};
  const page=await read(db);
  assert.equal(calls.filter(c=>!c.p_post_id).length,20,name+' stops at the 20-pass cap');
  assert.deepEqual(page.cards.map(c=>c.id),[ids[0],ids[1]],name+' keeps the cards found before the cap');
  assert.ok(page.next,name+' capped page must not return a null cursor');
  const cursor=JSON.parse(Buffer.from(page.next,'base64url').toString());
  assert.equal(cursor.id,ids[20*21-1],name+' cursor is the last raw row scanned');
  assert.equal(cursor.eaten_at,rows[20*21-1].eaten_at,name+' cursor keeps the raw timestamp');
 }
});

test('a group whose first photo is filtered out shows once at its earliest readable member',async()=>{
 const cards=[card(P3,'Later','u3'),card(P2,'Hot pot','u2')];
 const links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1},{group_id:'g1',post_id:P3,position:2}];
 const db={rpc:async(name,args)=>{
  if(name==='public_meal_group_links')return{data:links,error:null};
  if(name==='read_social_cards_for_posts'){
   const out=(args.p_post_ids??[]).flatMap(id=>{
    if(id===P1)return[];
    if(id===P2)return[card(P2,'Hot pot','u2')];
    if(id===P3)return[card(P3,'Later','u3')];
    return[];
   });
   return{data:out,error:null};
  }
  if(name==='read_social_cards'){
   if(args.p_post_id===P1)return{data:[],error:null};
   if(args.p_post_id===P2)return{data:[card(P2,'Hot pot','u2')],error:null};
   if(args.p_post_id===P3)return{data:[card(P3,'Later','u3')],error:null};
  }
  throw Error('unexpected '+name);
 }};
 // Batch 1 holds only the newest member P3: P2 is the earliest readable member, so P3 must not show the group yet.
 const first=await groupSocialCards(db,[cards[0]]);
 assert.deepEqual(first.map(c=>c.id),[]);
 // Batch 2 holds P2: the group shows once, carrying both readable photos.
 const second=await groupSocialCards(db,[cards[1]]);
 assert.deepEqual(second.map(c=>c.id),[P2]);
 assert.deepEqual(second[0].photos.map(p=>p.url),['u2','u3']);
 assert.deepEqual(second[0].group,{id:'g1',postIds:[P1,P2,P3]});
});

test('#1966 a signed-out visitor sees every photo of a group that spans pages, read as Everyone meals',async()=>{
 const links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1}],members={[P1]:card(P1,'','u1'),[P2]:card(P2,'Second','u2')},calls=[];
 const db={rpc:async(name,args)=>{calls.push(name);
  if(name==='public_meal_group_links')return{data:links,error:null};
  if(name==='read_public_meals'){assert.ok(args.p_ids.length<=20);return{data:args.p_ids.map(id=>members[id]).filter(Boolean),error:null};}
  if(name==='read_social_cards_for_posts')return{data:null,error:{code:'42501'}};
  if(name==='read_profile_cards')return{data:args.p_before_id?[]:[members[P1]],error:null};
  if(name==='read_meal_engagement')return{data:[],error:null};
  throw Error('unexpected '+name);}};
 const page=await readProfileCardPage(db,'h',undefined,true);
 assert.deepEqual(page.cards[0].photos.map(p=>p.url),['u1','u2']);assert.ok(!calls.includes('read_social_cards_for_posts'));
});
test('#1966 a failed member read is logged, and the card keeps its own photo',async t=>{
 const log=t.mock.method(console,'error',()=>{}),links=[{group_id:'g1',post_id:P1,position:0},{group_id:'g1',post_id:P2,position:1}];
 const db={rpc:async name=>name==='public_meal_group_links'?{data:links,error:null}:{data:null,error:{code:'57014'}}};
 const [shown]=await groupSocialCards(db,[card(P1,'','u1')]);assert.deepEqual(shown.photos.map(p=>p.url),['u1']);assert.equal(log.mock.callCount(),1);
});
