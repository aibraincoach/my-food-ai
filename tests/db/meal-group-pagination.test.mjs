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

function seed(){
 const userId=randomUUID(),handle='page_'+userId.slice(0,8),groups=21,size=24,standalone=3;
 const ids=[];const repIds=[];const rows=[];
 const now=Date.now();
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
test('feed and profile grid walk every page past the raw-batch pass cap with no meal lost',async()=>{
 const{userId,expected}=seed();
 // Read as the signed-in owner (authenticated RLS), matching the app.
 const b=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const nowSec=Math.floor(Date.now()/1000);
 const unsigned=b({alg:'HS256',typ:'JWT'})+'.'+b({role:'authenticated',iss:'supabase',iat:nowSec,exp:nowSec+3600,sub:userId});
 const token=unsigned+'.'+createHmac('sha256',process.env.TEST_JWT_SECRET).update(unsigned).digest('base64url');
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const probe=await db.from('posts').select('id,caption,visibility,status,eaten_at,created_at,post_media(id,photo_secret,position,storage_path,kind)').is('deleted_at',null).eq('user_id',userId).order('eaten_at',{ascending:false}).order('id',{ascending:false}).limit(25);
 assert.equal(probe.error,null,'probe grid posts failed: '+JSON.stringify(probe.error));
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
  const page=await getProfileGrid(db,userId,cursor);
  if(pages===0)firstNext=page.next;
  gridSeen.push(...page.posts.map(p=>p.id));pages++;
  cursor=page.next;if(!cursor)break;assert.ok(pages<10,'profile pagination did not terminate');
 }
 assert.ok(firstNext,'profile grid first page capped with more rows must return a cursor');
 assert.equal(new Set(gridSeen).size,gridSeen.length,'profile grid returned a duplicate meal');
 assert.deepEqual(new Set(gridSeen),new Set(expected),'profile grid lost a meal while walking pages');
});
