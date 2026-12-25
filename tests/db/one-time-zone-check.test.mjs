// #1769: every time-zone check uses public.is_time_zone, which accepts exactly
// what `exists(select 1 from pg_timezone_names where name=…)` accepted, without
// reading the tzdata files on each call.
import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
const db=process.env.TEST_SQL_DATABASE_URL;
const sql=input=>spawnSync('psql',['-XqAt','--dbname',db,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+input+'rollback;',encoding:'utf8',timeout:30000});
const ok=r=>{assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};

test('the cached names are exactly pg_timezone_names',()=>{
  assert.equal(ok(sql(`select count(*) from ((select name from public.time_zone_names except select name from pg_timezone_names)
    union all (select name from pg_timezone_names except select name from public.time_zone_names)) d;`)),'0');
});

test('accepts and rejects exactly what the pg_timezone_names check does, for every name, abbreviation and odd string',()=>{
  assert.equal(ok(sql(`select count(*) from (select name n from pg_timezone_names union select abbrev from pg_timezone_abbrevs
    union select unnest(array[null,'','Mars/Base','UTC+5','GMT+1','+01:00','-0530','utc','asia/tokyo','Asia/Tokyo ','JST','Z'])) s
    where public.is_time_zone(n) is distinct from exists(select 1 from pg_timezone_names where name=n);`)),'0');
  assert.equal(ok(sql(`select string_agg(z||'='||public.is_time_zone(z),',' order by z) from unnest(array['Asia/Tokyo','America/New_York','UTC','Mars/Base','','UTC+5','JST']) z;`)),
    '=false,America/New_York=true,Asia/Tokyo=true,JST=false,Mars/Base=false,UTC+5=false,UTC=true');
});

test('no function in public reads pg_timezone_names any more; the five callers use the shared check',()=>{
  assert.equal(ok(sql(`select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosrc ~ 'pg_timezone_names';`)),'0');
  assert.equal(ok(sql(`select string_agg(proname,',' order by proname) from pg_proc p join pg_namespace s on s.oid=p.pronamespace
    where s.nspname='public' and p.prosrc ~ 'public[.]is_time_zone[(]';`)),
    'admin_console_people,admin_people,guard_render_time_zone,require_capture_zone,reserve_post_upload_with_options');
});

test('each caller rejects a bad zone with its existing error and accepts a real one',()=>{
  ok(sql(String.raw`do $test$ declare u uuid:=gen_random_uuid(); z text; code text; msg text;
  begin
   insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'tz-'||left(u::text,8));
   -- One draft with a real zone, so the trigger case updates a row.
   perform public.reserve_post_upload_with_options(gen_random_uuid(),u,'',now(),'[{"position":0,"width":390,"height":390}]',null,null,false,'Asia/Jakarta');
   foreach z in array array['Mars/Base','','UTC+5','JST'] loop
    for kind in 1..5 loop
     begin
      if kind=1 then perform public.reserve_post_upload_with_options(gen_random_uuid(),u,'',now(),'[{"position":0,"width":390,"height":390}]',null,null,false,z);
      elsif kind=2 then perform public.require_capture_zone(z);
      elsif kind=3 then perform public.admin_people(z,now(),'{}'::uuid[]);
      elsif kind=4 then perform public.admin_console_people(u,'everyone','',1,z,now());
      else update public.post_upload_drafts set render_time_zone=z where user_id=u; end if;
      if kind<>5 or found then raise exception 'zone % accepted by caller %',z,kind; end if;
     exception when sqlstate '22023' or sqlstate 'PT400' then
      get stacked diagnostics code=returned_sqlstate, msg=message_text;
      -- Each caller's own message; every other argument is valid, so only the zone can fail.
      if msg is distinct from (array['Invalid capture time zone','A valid capture time zone is required','Invalid panel bounds','Unavailable','Invalid card time zone'])[kind] then raise; end if;
     end;
    end loop;
   end loop;
   foreach z in array array['Asia/Tokyo','America/New_York','UTC'] loop
    perform public.reserve_post_upload_with_options(gen_random_uuid(),u,'',now(),'[{"position":0,"width":390,"height":390}]',null,null,false,z);
    perform public.require_capture_zone(z);
    perform public.admin_people(z,now(),'{}'::uuid[]);
    -- Past its zone check the console needs an admin actor; any error but its
    -- bounds error ('Unavailable') means the zone was accepted.
    begin
     perform public.admin_console_people(u,'everyone','',1,z,now());
    exception when others then
     get stacked diagnostics msg=message_text;
     if msg='Unavailable' then raise exception 'admin_console_people refused %',z; end if;
    end;
   end loop;
   if (select count(*) from public.post_upload_drafts where user_id=u and render_time_zone in ('Asia/Tokyo','America/New_York','UTC','Asia/Jakarta'))<>4 then raise exception 'valid zones not stored'; end if;
  end $test$;`));
});
