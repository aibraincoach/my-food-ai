// #1486 step 1 guard (planner 12-14 04:14Z): after every migration, an attached
// photo's target path carries its stage generation, <user>/<post>/photos/<generation>/<pos>.jpg,
// so no path is ever written twice. A later migration that redefines
// prepare_post_photo_attachment from an older body (e.g. #1743's 0144, built on
// 0068) would silently revert that; this test fails instead.
import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
const db=process.env.TEST_SQL_DATABASE_URL;
const sql=input=>spawnSync('psql',['-XqAt','--dbname',db,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+input+'rollback;',encoding:'utf8',timeout:30000});
const ok=r=>{assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};

test('the live prepare_post_photo_attachment writes a generation-versioned target path',()=>{
  const body=ok(sql(`select string_agg(pg_get_functiondef(p.oid),E'\\n---\\n') from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname='prepare_post_photo_attachment';`));
  assert.ok(body,'prepare_post_photo_attachment exists');
  assert.equal(ok(sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='prepare_post_photo_attachment';`)),'1','one definition, no stale overload');
  assert.match(body,/'\/photos\/'\s*\|\|\s*split_part\(p_stage_path,\s*'\/',\s*2\)\s*\|\|\s*'\/'\s*\|\|\s*pos::text\s*\|\|\s*'\.jpg'/,
    'target_path must be <user>/<post>/photos/<generation>/<pos>.jpg');
  assert.doesNotMatch(body,/p_post_id::text\s*\|\|\s*'\/'\s*\|\|\s*pos::text\s*\|\|\s*'\.jpg'/,'the unversioned <user>/<post>/<pos>.jpg target is back');
});

test('upload publication keeps the version wrapper, revokes the old entrypoint, and preserves versioned paths',()=>{
 const definition=name=>ok(sql(`select pg_get_functiondef('${name}'::regprocedure);`));
 const wrapper=definition('public.publish_authored_post(text,jsonb,text)');
 assert.match(wrapper,/publish_authored_post_before_upload_generations/);
 assert.match(wrapper,/upload_generation/);
 assert.match(wrapper,/p_versioned_upload/);
 for(const role of ['anon','authenticated','service_role'])
  assert.equal(ok(sql(`select has_function_privilege('${role}','public.publish_authored_post_before_upload_generations(text,jsonb,text)','execute');`)),'f',role+' cannot bypass the version wrapper');
 assert.equal(ok(sql(`select has_function_privilege('service_role','public.publish_authored_post(text,jsonb,text)','execute');`)),'t');
 const publish=definition('public.publish_uploaded_post_before_saved(uuid,uuid)');
 assert.match(publish,/d\.upload_generation/);
 assert.match(publish,/'photos\/'\s*\|\|\s*d\.upload_generation::text/);
 const guard=definition('public.protect_generated_card_media()');
 assert.match(guard,/\/photos\//);
 assert.match(guard,/new\.storage_path = old\.storage_path/);
 assert.match(guard,/tg_op = 'UPDATE'/);
});

test('a zero-shot reservation cannot acquire photos under its legacy path on re-reservation',()=>{
 ok(sql(`do $$declare owner uuid:=gen_random_uuid();operation uuid:=gen_random_uuid();args jsonb;result jsonb;
 begin
 insert into auth.users(id)values(owner);insert into public.profiles(id,handle)values(owner,'zero_shot_'||owner);
 args:=jsonb_build_object('p_operation_id',operation,'p_user_id',owner,'p_caption','text draft','p_eaten_at',now(),'p_shots','[]'::jsonb,'p_not_eaten_positions','[]'::jsonb,'p_save_as_meal',false,'p_render_zone','UTC','p_versioned_upload',true);
 result:=public.publish_authored_post('upload_reserve',args,'en');
 begin
  perform public.publish_authored_post('upload_reserve',args||jsonb_build_object('p_shots',jsonb_build_array(jsonb_build_object('position',0,'width',1,'height',1))),'en');
  raise exception 'Zero-shot draft upgraded to a legacy photo path';
 exception when invalid_parameter_value then
  if sqlerrm<>'Selected photos changed; start a new draft' then raise;end if;
 end;
 if (select shots from public.post_upload_drafts where id=operation)<>'[]'::jsonb or (select upload_generation from public.post_upload_drafts where id=operation)is not null then raise exception 'Refused upgrade mutated the reservation';end if;
 end$$;`));
});
