// #1468: report list thumbnails must not write admin_content_audit photo rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function run(sql){
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+sql+'rollback;',encoding:'utf8',timeout:20000});
 return r;
}
test('admin_read_photo_thumb authorizes without photo surface audits; admin_read_photo still audits',()=>{
 const body=`
 do $t$ declare admin uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); media uuid:=gen_random_uuid(); before bigint; after bigint; thumb jsonb; full jsonb; begin
  insert into auth.users(id) values(admin),(rep);
  insert into public.profiles(id,handle,role) values(admin,'thumb_admin_'||substr(admin::text,1,8),'admin'),(rep,'thumb_rep_'||substr(rep::text,1,8),'user');
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p,rep,'Thumb meal',now(),'ready','everyone');
  insert into public.post_media(id,post_id,storage_path,kind,position) values(media,p,rep||'/'||p||'/0.jpg','photo',0);
  select count(*) into before from public.admin_content_audit where actor_id=admin and surface='photo';
  thumb:=public.admin_read_photo_thumb(admin,p,media);
  if thumb->>'storage_path' is distinct from rep||'/'||p||'/0.jpg' then raise exception 'thumb path wrong: %',thumb; end if;
  select count(*) into after from public.admin_content_audit where actor_id=admin and surface='photo';
  if after<>before then raise exception 'thumb wrote photo audits: % -> %',before,after; end if;
  full:=public.admin_read_photo(admin,p,media);
  if full->>'storage_path' is distinct from thumb->>'storage_path' then raise exception 'full read path wrong'; end if;
  select count(*) into after from public.admin_content_audit where actor_id=admin and surface='photo';
  if after<>before+1 then raise exception 'full read should audit once: % -> %',before,after; end if;
  begin perform public.admin_read_photo_thumb(rep,p,media); raise exception 'non-admin thumb allowed'; exception when insufficient_privilege then null; end;
 end $t$;
 select 'PHOTO_THUMB_NO_AUDIT_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PHOTO_THUMB_NO_AUDIT_PASS/);
});