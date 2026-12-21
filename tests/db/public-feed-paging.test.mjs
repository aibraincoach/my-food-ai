// SUPABASE_DB_URL=<disposable migrated DB with 0191+> node --import tsx --test tests/db/public-feed-paging.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {readPublicFeed,parsePublicCursor} from '../../src/lib/social/public-feed.ts';

function dbUrl(){
 const value=process.env.SUPABASE_DB_URL??process.env.TEST_SQL_DATABASE_URL;
 assert.ok(value,'SUPABASE_DB_URL required');
 return value;
}
function psql(sql,timeout=180000){
 const r=spawnSync('psql',['-XqAt','--dbname',dbUrl(),'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout});
 assert.equal(r.status,0,r.stderr||r.stdout);
 return r.stdout;
}
/** Seeds must commit for anon RPC reads; delete pfx_* fixture users after each test so later DB tests do not see our meals. */
function cleanupPagingFixture(){
 psql(`do $c$ declare u uuid; begin
  for u in select id from public.profiles where handle ~ '^pf[a-z]_' loop
   delete from public.meal_group_posts where user_id=u;
   delete from public.meal_groups where user_id=u;
   delete from public.posts where user_id=u;
   delete from public.profiles where id=u;
   delete from auth.users where id=u;
  end loop;
 end $c$;`,60000);
}
function photo(user,post){
 return `insert into public.post_media(post_id,storage_path,kind)values('${post}','${user}/${post}/p.jpg','photo');
update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now()
 where media_id in(select id from public.post_media where storage_path='${user}/${post}/p.jpg');`;
}
function anonDb(){
 return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
}
async function walkFeed(db){
 const pages=[];let cursor=null;
 for(let n=0;n<120;n++){
  const page=await readPublicFeed(db,cursor);
  pages.push(page);
  if(!page.next)break;
  assert.ok(page.next.length<=2048,'cursor exceeded 2048 bytes');
  cursor=page.next;
 }
 return pages;
}
function cardKey(card){return `${card.eaten_at}\0${card.id}`;}
function assertNonIncreasing(cards){
 for(let i=1;i<cards.length;i++){
  const a=cardKey(cards[i-1]),b=cardKey(cards[i]);
  assert.ok(a>=b,`order broke at ${cards[i-1].id} -> ${cards[i].id}`);
 }
}

test('a: walks past 35 groups and 20 singles with no duplicate posts',async()=>{
 try{
 const users=[randomUUID(),randomUUID(),randomUUID()];
 let sql=users.map(u=>`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfa_${u.slice(0,8)}');`).join('\n');
 const groupMeta=[];const singles=[];let slot=0;
 for(let g=0;g<35;g++){
  const gid=randomUUID(),owner=users[g%3],size=2+(g%3),members=[];
  for(let p=0;p<size;p++){
   const pid=randomUUID();slot++;
   members.push({pid,position:p,slot});
   sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${owner}','ready','everyone',now()+interval '${5-slot} seconds');${photo(owner,pid)}`;
  }
  sql+=`insert into public.meal_groups(id,user_id)values('${gid}','${owner}');`;
  sql+=members.map(m=>`insert into public.meal_group_posts(group_id,post_id,user_id,position)values('${gid}','${m.pid}','${owner}',${m.position});`).join('\n');
  groupMeta.push({gid,anchor:members[0].pid,postIds:members.map(m=>m.pid)});
 }
 for(let s=0;s<20;s++){
  const owner=users[s%3],pid=randomUUID();slot++;
  singles.push(pid);
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${owner}','ready','everyone',now()+interval '${5-slot} seconds');${photo(owner,pid)}`;
 }
 psql(sql);
 const ourPosts=new Set(groupMeta.flatMap(g=>g.postIds).concat(singles));
 const pages=await walkFeed(anonDb());
 const cards=pages.flatMap(p=>p.cards).filter(c=>c.group?c.group.postIds.every(id=>ourPosts.has(id)):ourPosts.has(c.id));
 assert.equal(cards.length,55,'total card count');
 const postHits=new Map();
 const grouped=new Map();
 for(const card of cards){
  if(card.group){
   assert.equal(card.id,card.group.postIds[0],'anchor must lead group postIds');
   grouped.set(card.group.id,card.group.postIds);
   for(const pid of card.group.postIds)postHits.set(pid,(postHits.get(pid)??0)+1);
  }else postHits.set(card.id,(postHits.get(card.id)??0)+1);
 }
 for(const g of groupMeta){
  assert.ok(grouped.has(g.gid),`group ${g.gid} missing`);
  assert.deepEqual(grouped.get(g.gid),g.postIds);
 }
 for(const [pid,count] of postHits)assert.equal(count,1,`post ${pid} appeared ${count} times`);
 for(const pid of singles)assert.equal(postHits.get(pid),1);
 for(let i=2;i<pages.length;i++){
  const slice=pages[i].cards.filter(c=>c.group?c.group.postIds.every(id=>ourPosts.has(id)):ourPosts.has(c.id));
  assertNonIncreasing(slice);
 }
}finally{cleanupPagingFixture();}
});

test('b: grouped meal appears once at the anchor time across a page boundary',async()=>{
 try{
 const u=randomUUID(),gid=randomUUID();
 const anchor=randomUUID(),newer=randomUUID(),solo=randomUUID();
 let sql=`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfb_${u.slice(0,8)}');`;
 sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${solo}','${u}','ready','everyone',now()+interval '4 minutes'),('${anchor}','${u}','ready','everyone',now()+interval '2 minutes'),('${newer}','${u}','ready','everyone',now()+interval '3 minutes');${photo(u,solo)}${photo(u,anchor)}${photo(u,newer)}`;
 sql+=`insert into public.meal_groups(id,user_id)values('${gid}','${u}');
insert into public.meal_group_posts(group_id,post_id,user_id,position)values('${gid}','${anchor}','${u}',0),('${gid}','${newer}','${u}',1);`;
 for(let i=4;i<=14;i++){
  const pid=randomUUID();
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${u}','ready','everyone',now()+interval '${5-i} seconds');${photo(u,pid)}`;
 }
 psql(sql);
 const pages=await walkFeed(anonDb());
 const groupCard=pages.flatMap(p=>p.cards).find(c=>c.group?.id===gid);
 assert.ok(groupCard,'group card missing');
 assert.equal(groupCard.id,anchor);
 assert.deepEqual(groupCard.group.postIds,[anchor,newer]);
 const allIds=pages.flatMap(p=>p.cards.map(c=>c.id));
 assert.equal(allIds.filter(id=>id===newer).length,0,'newer member leaked as its own card');
}finally{cleanupPagingFixture();}
});

test('c: partial eligibility splits a group into eligible singles only',async()=>{
 try{
 const u=randomUUID(),gid=randomUUID(),p1=randomUUID(),p2=randomUUID(),priv=randomUUID();
 let sql=`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfc_${u.slice(0,8)}');`;
 for(const [pid,vis,offs] of[[p1,'everyone',1],[p2,'everyone',2],[priv,'only_me',3]]){
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${u}','ready','${vis}',now()-interval '${offs} minutes');${photo(u,pid)}`;
 }
 sql+=`insert into public.meal_groups(id,user_id)values('${gid}','${u}');
insert into public.meal_group_posts(group_id,post_id,user_id,position)values('${gid}','${p1}','${u}',0),('${gid}','${p2}','${u}',1),('${gid}','${priv}','${u}',2);`;
 psql(sql);
 const ours=new Set([p1,p2,priv]);
 const cards=(await walkFeed(anonDb())).flatMap(p=>p.cards).filter(c=>c.group?c.group.postIds.some(id=>ours.has(id)):ours.has(c.id));
 assert.equal(cards.filter(c=>c.group?.id===gid).length,0);
 assert.deepEqual(cards.map(c=>c.id).sort(),[p1,p2].sort());
 assert.ok(!cards.some(c=>c.id===priv));
}finally{cleanupPagingFixture();}
});

 test('d: first page caps one person to two cards when they have four groups and two singles',async()=>{
 try{
 const u=randomUUID();let sql=`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfd_${u.slice(0,8)}');`;
 let slot=0;const cardIds=[];
 for(let g=0;g<4;g++){
  const gid=randomUUID(),a=randomUUID(),b=randomUUID();slot++;
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${a}','${u}','ready','everyone',now()+interval '${5-slot} minutes'),('${b}','${u}','ready','everyone',now()+interval '${5-slot} minutes');${photo(u,a)}${photo(u,b)}`;
  sql+=`insert into public.meal_groups(id,user_id)values('${gid}','${u}');
insert into public.meal_group_posts(group_id,post_id,user_id,position)values('${gid}','${a}','${u}',0),('${gid}','${b}','${u}',1);`;
  cardIds.push(a);
 }
 for(let s=0;s<2;s++){
  const pid=randomUUID();slot++;
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${u}','ready','everyone',now()+interval '${5-slot} minutes');${photo(u,pid)}`;
  cardIds.push(pid);
 }
 psql(sql);
 const ours=new Set(cardIds);
 const pages=await walkFeed(anonDb());
 const first=pages[0].cards.filter(c=>ours.has(c.id));
 assert.equal(first.length,2,'first page should include only two of the author cards');
 const seen=pages.flatMap(p=>p.cards.map(c=>c.id)).filter(id=>ours.has(id));
 assert.deepEqual([...new Set(seen)].sort(),cardIds.sort());
 assert.ok(pages.some((p,i)=>i>0&&p.cards.some(c=>ours.has(c.id))),'remaining author cards continue on later pages');
}finally{cleanupPagingFixture();}
});

test('e: microsecond ties at a page boundary still show each card once',async()=>{
 try{
 const u=randomUUID();const ids=[];
 let sql=`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfe_${u.slice(0,8)}');\n`;
 sql+=`create temp table tie_e(t timestamptz);
insert into tie_e select date_trunc('milliseconds', clock_timestamp() - interval '1 second');\n`;
 for(let i=0;i<14;i++){
  const pid=randomUUID();ids.push(pid);
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)select '${pid}','${u}','ready','everyone',t from tie_e;${photo(u,pid)}`;
 }
 psql(sql);
 const ours=new Set(ids);
 const pages=await walkFeed(anonDb());
 const seen=pages.flatMap(p=>p.cards.map(c=>c.id)).filter(id=>ours.has(id));
 assert.equal(new Set(seen).size,14);
 assert.equal(seen.length,14);
}finally{cleanupPagingFixture();}
});

test('g: main and emittedGroups cursors load page 2 without repeating page-1 cards',async()=>{
 try{
 const u=randomUUID();const ids=[];
 let sql=`insert into auth.users(id)values('${u}');insert into public.profiles(id,handle)values('${u}','pfg_${u.slice(0,8)}');`;
 for(let i=0;i<20;i++){
  const pid=randomUUID();ids.push(pid);
  sql+=`insert into public.posts(id,user_id,status,visibility,eaten_at)values('${pid}','${u}','ready','everyone',now()-interval '${i} seconds');${photo(u,pid)}`;
 }
 psql(sql);
 const db=anonDb();
 const page1=await readPublicFeed(db,null);
 assert.ok(page1.next,'expected a second page');
 const page1Ids=new Set(page1.cards.map(c=>c.id));
 const enc=obj=>btoa(JSON.stringify(obj)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 const legacy=enc({excluded:[...page1Ids],before:null,emittedGroups:[randomUUID()]});
 for(const cursor of [page1.next,legacy]){
  const page2=await readPublicFeed(db,cursor);
  for(const card of page2.cards)assert.ok(!page1Ids.has(card.id),`cursor repeated ${card.id}`);
 }
}finally{cleanupPagingFixture();}
});

test('f: SQL refuses oversized excluded lists; parsePublicCursor refuses bad cursors',async()=>{
 const bad=spawnSync('psql',['-XqAt','--dbname',dbUrl(),'-v','ON_ERROR_STOP=1'],{input:`select * from public.public_meal_ids(null,null,12,array(select gen_random_uuid() from generate_series(1,13)));`,encoding:'utf8',timeout:10000});
 assert.notEqual(bad.status,0,'13 excluded ids should be refused');
 assert.throws(()=>parsePublicCursor('not-valid-base64!!!'));
 const many=Array.from({length:13},()=>randomUUID());
 const raw=btoa(JSON.stringify({excluded:many,before:null})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 assert.throws(()=>parsePublicCursor(raw));
});