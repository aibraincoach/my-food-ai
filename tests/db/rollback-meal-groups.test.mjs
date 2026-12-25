// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/rollback-meal-groups.test.mjs
// #1810 Part 2 back-out: apply 0181-0192 (the migrated stack), seed one group of
// three photos with media and foods, run the rollback SQL, then check that the
// old functions are back, the new tables and columns are gone, the posts/photos/
// items are intact, and the restored old delete_post on one photo deletes only
// that photo. The migrations are re-applied at the end so later DB tests see the
// full schema again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const migrationDir=path.join(path.dirname(fileURLToPath(import.meta.url)),'../../supabase/migrations');

function psql(sql,{file}={}){
 const args=['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'];
 if(file)args.push('-f',file);
 return spawnSync('psql',args,{input:file?undefined:sql,encoding:'utf8',timeout:60000});
}
function one(sql){
 const r=psql(sql);assert.equal(r.status,0,r.stderr);return r.stdout.trim();
}
const groupMigrationFiles=['0181_meal_groups.sql','0182_meal_group_delete_restore.sql','0183_meal_group_suggestions.sql','0184_public_meal_group_links.sql','0185_meal_group_notification_read.sql','0186_meal_group_map.sql','0187_owner_meal_group_access.sql','0188_meal_group_share_links.sql','0189_meal_group_visibility.sql','0190_meal_group_pplx_rework.sql','0191_public_meal_ids_cards.sql','0192_join_share_pplx_medium.sql','0193_owner_mcp_feed_merge_remove_dismiss.sql'];
let groupSchemaPresent=true;
function reapplyVenuesMap(){
 // Prefer 0198 owner-map + publish fixes; falling back to 0197 keeps older stacks working.
 for (const file of ['0198_venues_pplx_blocking.sql', '0197_venues.sql']) {
  const migrationPath=path.join(migrationDir,file);
  if(!existsSync(migrationPath))continue;
  const body=readFileSync(migrationPath,'utf8');
  const map=body.match(/create or replace function public\.map_my_places\(\)[\s\S]*?^end \$\$;/m);
  const publish=body.match(/create or replace function public\.publish_uploaded_post_before_saved\([\s\S]*?^end \$\$;/m);
  if(!map&&!publish)continue;
  const r=psql(`${publish?.[0]??''}${map?`${map[0]}
revoke all on function public.map_my_places() from public, anon;
grant execute on function public.map_my_places() to authenticated, service_role;
`:''}notify pgrst, 'reload schema';`);
  if(r.status!==0)throw new Error('reapply venues from '+file+': '+r.stderr);
  return;
 }
 throw new Error('map_my_places missing from 0197/0198 migrations');
}
function reapplyGroupMigrations(){
 if(groupSchemaPresent)return;
 for(const file of groupMigrationFiles){
  const r=psql('',{file:new URL('../../supabase/migrations/'+file,import.meta.url).pathname});
  if(r.status!==0)throw new Error(file+': '+r.stderr);
 }
 reapplyVenuesMap();
 // The files above put back older owner_mcp bodies; 0203 is the current one.
 const gaps=psql('',{file:path.join(migrationDir,'0203_meal_visibility_gaps.sql')});
 if(gaps.status!==0)throw new Error('0203: '+gaps.stderr);
 // 0214 replaces the same readers; undoing it first drops its helpers so that it can run again.
 for(const file of ['../rollbacks/0214_shared_meals_first.down.sql','0214_shared_meals_first.sql']){
  const shared=psql('',{file:path.join(migrationDir,file)});
  if(shared.status!==0)throw new Error(file+': '+shared.stderr);
 }
 groupSchemaPresent=true;
}

test('0181-0193 rollback restores the old functions, drops the group schema, keeps data and restores per-photo delete',async t=>{
 t.after(()=>{try{reapplyGroupMigrations();}catch(err){console.error(err);process.exitCode=1;}});
 const fixture=`
 do $f$ declare u uuid:=gen_random_uuid(); p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; begin
  insert into auth.users(id) values(u);
  insert into public.profiles(id,handle) values(u,'rb_'||substr(u::text,1,8));
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,false);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
   (p1,u,'one','2026-11-15T09:40:00Z','ready','everyone','2026-11-15T09:40:00Z'),
   (p2,u,'two','2026-11-15T09:42:00Z','ready','everyone','2026-11-15T09:42:00Z'),
   (p3,u,'three','2026-11-15T09:44:00Z','ready','everyone','2026-11-15T09:44:00Z');
  insert into public.post_locations(post_id,lat,lng) values (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  insert into public.post_media(id,post_id,storage_path,position,kind) values
   (gen_random_uuid(),p1,'rb/p1.jpg',0,'photo'),(gen_random_uuid(),p2,'rb/p2.jpg',0,'photo'),(gen_random_uuid(),p3,'rb/p3.jpg',0,'photo');
  insert into public.post_items(id,post_id,name,portion_text,portion_grams,source) values
   (gen_random_uuid(),p1,'Rice','100 g',100,'model'),(gen_random_uuid(),p2,'Soup','100 g',100,'model'),(gen_random_uuid(),p3,'Tea','100 g',100,'model');
  g:=public.group_meals(array[p1,p2,p3],'UTC');
  if g->>'ok'<>'true' then raise exception 'group seed failed: %',g; end if;
  perform set_config('request.jwt.claims','',false);
 end $f$;
 select u.id||','||(select string_agg(p.id::text,',' order by p.eaten_at) from public.posts p where p.user_id=u.id) from public.profiles u where u.handle like 'rb_%' order by u.created_at desc limit 1;
 `;
 const seed=one(fixture);const [userId,p1,p2,p3]=seed.split(',');
 assert.ok(userId&&p1&&p2&&p3,'seed ids');
 assert.equal(one(`select count(*) from public.meal_group_posts where user_id='${userId}'`),'3');

 const rollback=readFileSync(new URL('../../supabase/rollbacks/0181_0192_meal_groups.down.sql',import.meta.url),'utf8');
 const down=psql(rollback);assert.equal(down.status,0,down.stderr);
 groupSchemaPresent=false;

 assert.equal(one(`select pg_get_function_result(p.oid) like '%group_id%' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='public_meal_ids' order by p.oid desc limit 1`),'f','rollback restores pre-0191 public_meal_ids');
 assert.doesNotThrow(()=>one('select count(*) from public.public_meal_ids(null,null,1,null)'));

 // Old functions are restored (their 0036/0137/0173/0175/0176 bodies, not the group-aware ones).
 assert.equal(one(`select prosrc like '%owner_remove_post_data(''delete'',p_post_id,p_paths)%' and prosrc not like '%meal_group_posts%' from pg_proc where proname='delete_post'`),'t');
 assert.equal(one(`select prosrc like '%update public.posts set deleted_at=null where id=p_post_id%' and prosrc not like '%meal_group_posts%' from pg_proc where proname='restore_post'`),'t');
 assert.equal(one(`select prosrc not like '%meal_group%' from pg_proc where proname='map_my_places'`),'t');
 assert.equal(one(`select prosrc not like '%meal_group%' from pg_proc where proname='read_meal_share_link'`),'t');
 assert.equal(one(`select prosrc not like '%meal_group%' from pg_proc where proname='owner_mcp_list_meals'`),'t');
 assert.equal(one(`select prosrc not like '%meal_group%' from pg_proc where proname='owner_mcp_get_meal'`),'t');
 assert.equal(one(`select prosrc not like '%meal_group%' from pg_proc where proname='owner_mcp_get_feed'`),'t');
 assert.equal(one(`select public.owner_mcp_table_columns('meal_groups') is null and public.owner_mcp_table_columns('meal_group_posts') is null and public.owner_mcp_table_order('meal_groups') is null`),'t');
 // New tables, columns, trigger and functions are gone.
 assert.equal(one(`select count(*) from information_schema.tables where table_schema='public' and table_name in('meal_groups','meal_group_posts','meal_group_questions','meal_group_dismissals','meal_group_share_links')`),'0');
 assert.equal(one(`select count(*) from information_schema.columns where table_schema='public' and table_name='profiles' and column_name in('group_suggestions_enabled','group_notify')`),'0');
 assert.equal(one(`select count(*) from pg_trigger where tgname='meal_group_posts_answered'`),'0');
 const gone=['group_meals','join_meal_group','remove_meal_from_group','split_meal_group','meal_group_can_link','meal_group_distance_m','meal_group_distance_metres','suggest_meal_group','dismiss_meal_group_suggestion','day_meal_group_suggestion','answer_meal_group_question','due_meal_group_notifications','mark_meal_group_notification_sent','record_meal_group_push_result','set_meal_group_settings','meal_group_sitting','meal_group_posts_answered','public_meal_group_links','read_meal_group_notifications','ack_meal_group_auto_join','owner_meal_group_links','replace_meal_group_share_link','configure_meal_group_share_link','owner_meal_group_link_cipher','meal_group_share_details','set_meal_visibility','shift_meal_eaten_at','claim_due_meal_group_notification','release_meal_group_notification_claim','read_social_cards_for_posts','profile_meal_group_count_reduction','meal_group_max_members','meal_group_prune_empty_group'];
 assert.equal(one(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in(${gone.map(name=>`'${name}'`).join(',')})`),'0');
 // Posts, photos and foods are intact.
 assert.equal(one(`select count(*) from public.posts where user_id='${userId}'`),'3');
 assert.equal(one(`select count(*) from public.post_media where post_id in('${p1}','${p2}','${p3}')`),'3');
 assert.equal(one(`select count(*) from public.post_items where post_id in('${p1}','${p2}','${p3}')`),'3');

 // Old delete_post on one photo deletes only that photo, not the old group.
 assert.equal(one(`
  do $d$ begin
   perform set_config('request.jwt.claims',jsonb_build_object('sub','${userId}','role','authenticated')::text,false);
   if public.delete_post('${p1}',array[]::text[]) is not true then raise exception 'old delete_post refused'; end if;
  end $d$; select 'ok'`),'ok');
 // The old delete_post soft-deletes only the named photo; the other two stay live.
 assert.equal(one(`select count(*) from public.posts where user_id='${userId}' and deleted_at is not null and id='${p1}'`),'1');
 assert.equal(one(`select count(*) from public.posts where user_id='${userId}' and deleted_at is null and id in('${p2}','${p3}')`),'2');
 assert.equal(one(`select count(*) from public.post_media where post_id in('${p1}','${p2}','${p3}')`),'3');
 assert.equal(one(`select count(*) from public.post_items where post_id in('${p1}','${p2}','${p3}')`),'3');

 reapplyGroupMigrations();
 assert.equal(one(`select count(*) from information_schema.tables where table_schema='public' and table_name='meal_groups'`),'1');
 assert.equal(one(`select 'group_suggestions_enabled' = any(public.owner_mcp_table_columns('profiles')) and public.owner_mcp_table_columns('meal_groups') is not null`),'t','re-apply left owner MCP catalog stale');
 assert.doesNotThrow(()=>one('select count(*) from public.public_meal_ids(null,null,1,null)'),'group-aware public_meal_ids works after re-apply');
});
