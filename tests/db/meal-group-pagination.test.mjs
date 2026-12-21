// SUPABASE_DB_URL=<isolated migrated database> node --import tsx --test tests/db/meal-group-pagination.test.mjs
// #1810: 21 hot-pot-sized groups (24 photos each) trip the 20-pass raw-batch cap
// in getFeed and getProfileGrid; walking every page must return every meal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID,createHmac} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {getFeed,FEED_PAGE_SIZE} from '../../src/lib/posts/feed.ts';
import {getProfileGrid} from '../../src/lib/posts/grid.ts';
import {parseCollectionCursor} from '../../src/lib/posts/collection-cursor.ts';

function authedClient(userId){
 const b=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const nowSec=Math.floor(Date.now()/1000);
 const unsigned=b({alg:'HS256',typ:'JWT'})+'.'+b({role:'authenticated',aud:'authenticated',iss:'supabase',iat:nowSec,exp:nowSec+3600,sub:userId});
 const token=unsigned+'.'+createHmac('sha256',process.env.TEST_JWT_SECRET).update(unsigned).digest('base64url');
 return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
}

function seed(){
 const userId=randomUUID(),handle='page_'+userId.slice(0,8),groups=21,size=24,standalone=3;
 const ids=[];const repIds=[];const rows=[];
 const now=Date.UTC(2026,10,15,10,0,0);
 let minute=0;
 for(let g=0;g<groups;g++){
  const gid=randomUUID();ids.push(gid);
  for(let p=0;p<size;p++){
   const pid=randomUUID();minute++;
   // position 0 is the earliest photo (the group's representative), which sorts
   // last among its group in eaten_at desc order.
   rows.push({pid,gid,position:size-1-p,at:new Date(now-minute*60_000).toISOString()});
   if(size-1-p===0)repIds.push(pid);
  }
 }
 const standaloneIds=[];
 for(let i=0;i<standalone;i++){const pid=randomUUID();minute++;rows.push({pid,gid:null,position:0,at:new Date(now-minute*60_000).toISOString()});standaloneIds.push(pid);}
 const sql=`insert into auth.users(id) values('${userId}');
 insert into public.profiles(id,handle) values('${userId}','${handle}');
 insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
 ${rows.map(r=>`('${r.pid}','${userId}','Meal ${r.pid.slice(0,6)}','${r.at}','ready','everyone','${r.at}')`).join(',\n')};
 ${ids.map(id=>`insert into public.meal_groups(id,user_id) values('${id}','${userId}');`).join('\n')}
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values
 ${rows.filter(r=>r.gid).map(r=>`('${r.gid}','${r.pid}','${userId}',${r.position})`).join(',\n')};`;
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:60000});
 assert.equal(r.status,0,r.stderr);
 return{userId,expected:[...repIds,...standaloneIds]};
}
test('feed and profile grid load a grouped card with more than eighty members',async()=>{
 const userId=randomUUID(),handle='big_'+userId.slice(0,8),gid=randomUUID(),size=85;
 const now=Date.UTC(2026,10,16,12,0,0);
 const rows=[];for(let p=0;p<size;p++){rows.push({pid:randomUUID(),position:size-1-p,at:new Date(now-p*60_000).toISOString()});}
 const ids=rows.map(r=>r.pid);
 const sql=`insert into auth.users(id) values('${userId}');
 insert into public.profiles(id,handle) values('${userId}','${handle}');
 insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
 ${rows.map(r=>`('${r.pid}','${userId}','Meal ${r.position}','${r.at}','ready','everyone','${r.at}')`).join(',\n')};
 insert into public.meal_groups(id,user_id) values('${gid}','${userId}');
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values
 ${rows.map(r=>`('${gid}','${r.pid}','${userId}',${r.position})`).join(',\n')};`;
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:60000});
 assert.equal(r.status,0,r.stderr);
 const rep=ids[size-1];
 const db=authedClient(userId);
 const feed=await getFeed(db,userId,null,'UTC',FEED_PAGE_SIZE,{summaries:false});
 assert.equal(feed.posts.length,1,'one grouped representative on the feed page');
 assert.equal(feed.posts[0].id,rep,'representative is the earliest photo');
 assert.equal(feed.posts[0].group?.postIds?.length,size,'feed merged every group member');
 assert.deepEqual(new Set(feed.posts[0].group?.postIds),new Set(ids));
 const grid=await getProfileGrid(db,userId);
 assert.equal(grid.posts.length,1,'one grouped representative on the profile grid');
 assert.equal(grid.posts[0].id,rep);
 assert.equal(grid.posts[0].group?.postIds?.length,size,'profile grid merged every group member');
 assert.deepEqual(new Set(grid.posts[0].group?.postIds),new Set(ids));
});

test('feed and profile grid walk every page past the raw-batch pass cap with no meal lost',async()=>{
 const{userId,expected}=seed();
 const db=authedClient(userId);
 // Feed: first page hits the cap (17 reps in 420 raw rows), so next must not be null.
 const feedSeen=[];let cursor=null,pages=0,firstNext=null;
 for(;;){
  const page=await getFeed(db,userId,cursor,'UTC',FEED_PAGE_SIZE,{summaries:false});
  if(pages===0)firstNext=page.nextCursor;
  feedSeen.push(...page.posts.map(p=>p.id));pages++;
  cursor=page.nextCursor;if(!cursor)break;assert.ok(pages<10,'feed pagination did not terminate');
 }
 assert.ok(firstNext,'feed first page capped with more rows must return a cursor');
 assert.equal(new Set(feedSeen).size,feedSeen.length,'feed returned a duplicate meal');
 assert.deepEqual(new Set(feedSeen),new Set(expected),'feed lost a meal while walking pages');
 // Profile grid: first page hits the cap (20 reps in 500 raw rows).
 const gridSeen=[];cursor=null;pages=0;firstNext=null;
 for(;;){
  const page=await getProfileGrid(db,userId,cursor?parseCollectionCursor(cursor):undefined);
  if(pages===0)firstNext=page.next;
  gridSeen.push(...page.posts.map(p=>p.id));pages++;
  cursor=page.next;if(!cursor)break;assert.ok(pages<10,'profile pagination did not terminate');
 }
 assert.ok(firstNext,'profile grid first page capped with more rows must return a cursor');
 assert.equal(new Set(gridSeen).size,gridSeen.length,'profile grid returned a duplicate meal');
 assert.deepEqual(new Set(gridSeen),new Set(expected),'profile grid lost a meal while walking pages');
});

test('social and profile card pages walk past the raw-batch pass cap with no meal lost',async()=>{
 const {readSocialCardPage,readProfileCardPage}=await import('../../src/lib/social/read.ts');
 const author=randomUUID(),viewer=randomUUID(),authorHandle='page_a_'+author.slice(0,8);
 const groups=21,size=24,ids=[],rows=[];const now=Date.UTC(2026,10,15,10,0,0);let minute=0;
 for(let g=0;g<groups;g++){
  const gid=randomUUID();ids.push(gid);
  for(let p=0;p<size;p++){
   const pid=randomUUID();minute++;
   rows.push({pid,gid,position:size-1-p,at:new Date(now-minute*60_000).toISOString()});
  }
 }
 const sql=`insert into auth.users(id) values('${author}'),('${viewer}');
 insert into public.profiles(id,handle) values('${author}','${authorHandle}'),('${viewer}','page_v_${viewer.slice(0,8)}');
 insert into public.follows(follower_id,followee_id,status,accepted_at) values('${viewer}','${author}','accepted',now());
 insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
 ${rows.map(r=>`('${r.pid}','${author}','Meal ${r.pid.slice(0,6)}','${r.at}','ready','everyone','${r.at}')`).join(',\n')};
 ${ids.map(id=>`insert into public.meal_groups(id,user_id) values('${id}','${author}');`).join('\n')}
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values
 ${rows.map(r=>`('${r.gid}','${r.pid}','${author}',${r.position})`).join(',\n')};`;
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:60000});
 assert.equal(r.status,0,r.stderr);
 const db=authedClient(viewer);
 const expected=new Set(rows.filter(r=>r.position===0).map(r=>r.pid));
 for(const [name,read] of [['social',cursor=>readSocialCardPage(db,{before:cursor})],['profile',cursor=>readProfileCardPage(db,authorHandle,cursor)]]){
  const seen=[];let cursor=undefined,pages=0,firstNext=null;
  for(;;){
   const page=await read(cursor);
   if(pages===0)firstNext=page.next;
   seen.push(...page.cards.map(c=>c.id));pages++;
   cursor=page.next??undefined;if(!cursor)break;assert.ok(pages<10,name+' pagination did not terminate');
  }
  assert.ok(firstNext,name+' first page capped with more rows must return a cursor');
  assert.equal(new Set(seen).size,seen.length,name+' returned a duplicate meal');
  assert.deepEqual(new Set(seen),expected,name+' lost a meal while walking pages');
 }
});

test('feed keeps a group card when its first photo is filtered out (needs_input)',async()=>{
 const {getFeed}=await import('../../src/lib/posts/feed.ts');
 const userId=randomUUID(),handle='hid_'+userId.slice(0,8),gid=randomUUID();
 const ids=[randomUUID(),randomUUID(),randomUUID()];
 const now=Date.UTC(2026,10,15,10,0,0);
 const at=i=>new Date(now-(30-i)*60_000).toISOString();
 const sql=`insert into auth.users(id) values('${userId}');
 insert into public.profiles(id,handle) values('${userId}','${handle}');
 insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
  ('${ids[0]}','${userId}','first','${at(0)}','needs_input','everyone','${at(0)}'),
  ('${ids[1]}','${userId}','second','${at(1)}','ready','everyone','${at(1)}'),
  ('${ids[2]}','${userId}','third','${at(2)}','ready','everyone','${at(2)}');
 insert into public.meal_groups(id,user_id) values('${gid}','${userId}');
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values
  ('${gid}','${ids[0]}','${userId}',0),('${gid}','${ids[1]}','${userId}',1),('${gid}','${ids[2]}','${userId}',2);`;
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:60000});
 assert.equal(r.status,0,r.stderr);
 const db=authedClient(userId);
 const page=await getFeed(db,userId,null,'UTC',FEED_PAGE_SIZE,{summaries:false});
 assert.equal(page.posts.length,1,'group with a filtered first photo must still show once');
 assert.equal(page.posts[0].id,ids[1],'the earliest visible member stands in for the filtered first photo');
 assert.deepEqual(page.posts[0].group?.postIds,ids,'the card still carries the whole group');
});

test('feed shows a filtered-representative group once across a page boundary',async()=>{
 const {getFeed}=await import('../../src/lib/posts/feed.ts');
 const userId=randomUUID(),handle='hix_'+userId.slice(0,8),gid=randomUUID(),solo=randomUUID();
 const ids=[randomUUID(),randomUUID(),randomUUID()];
 const now=Date.UTC(2026,10,15,10,0,0);
 const at=m=>new Date(now-m*60_000).toISOString();
 const sql=`insert into auth.users(id) values('${userId}');
 insert into public.profiles(id,handle) values('${userId}','${handle}');
 insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
  ('${solo}','${userId}','solo','${at(1)}','ready','everyone','${at(1)}'),
  ('${ids[0]}','${userId}','first','${at(2)}','needs_input','everyone','${at(2)}'),
  ('${ids[1]}','${userId}','second','${at(3)}','ready','everyone','${at(3)}'),
  ('${ids[2]}','${userId}','third','${at(4)}','ready','everyone','${at(4)}');
 insert into public.meal_groups(id,user_id) values('${gid}','${userId}');
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values
  ('${gid}','${ids[0]}','${userId}',0),('${gid}','${ids[1]}','${userId}',1),('${gid}','${ids[2]}','${userId}',2);`;
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:60000});
 assert.equal(r.status,0,r.stderr);
 const db=authedClient(userId);
 const seen=[];let cursor=null,pages=0;
 for(;;){
  const page=await getFeed(db,userId,cursor,'UTC',1,{summaries:false});
  seen.push(...page.posts.map(p=>p.id));pages++;
  cursor=page.nextCursor;if(!cursor)break;assert.ok(pages<10,'pagination did not terminate');
 }
 assert.deepEqual(seen,[solo,ids[1]],'each meal once, group shown at its earliest visible photo');
});
