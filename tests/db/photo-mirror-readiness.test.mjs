// Disposable blank PostgreSQL database only. No application tables may exist.
// This rehearses 0108's guard/RLS and atomic avatar cleanup; it does not replay publication.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const migration=readFileSync(new URL('../../supabase/migrations/0108_photo_mirror_readiness.sql',import.meta.url),'utf8');
test('mirror readiness is certified by the service, never the owner',()=>{
 assert.ok(process.env.PHOTO_MIRROR_TEST_DB_URL,'Run through npm run test:db to provision a blank photo database');
 const blank=new URL(process.env.PHOTO_MIRROR_TEST_DB_URL);
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(blank.hostname),'Disposable loopback database only');
 assert.match(blank.pathname,/^\/mfa_photo_mirror_[0-9]+_[a-f0-9]{12}$/,'Runner-owned blank database required');
 const sql=`\\set ON_ERROR_STOP on
begin;
set local statement_timeout='5s';set local lock_timeout='1s';
do $$ begin if to_regclass('public.post_media') is not null then raise exception 'Blank database required'; end if; end $$;
do $$ begin if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls;end if;end $$;
create schema auth;
create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.avatar_owner'',true),'''')::uuid';
create table public.profiles(id uuid primary key,avatar_media_id uuid);
create table public.jobs(post_id uuid,kind text,priority smallint,status text,payload jsonb);
create table public.post_media(id integer primary key,owner_name text not null,storage_path text,position integer);
alter table public.post_media enable row level security;
create policy owner_all on public.post_media for all to authenticated using(owner_name='alice') with check(owner_name='alice');
grant usage on schema public to authenticated,anon,service_role;
grant all on public.post_media to authenticated,anon,service_role;
${migration}
set local role authenticated;
do $$ begin
 begin insert into public.post_media values(1,'alice','alice/post/0.jpg',0,'sharp-v2:'||repeat('a',64));raise exception 'Owner forged insert marker';exception when insufficient_privilege then if position('server managed' in SQLERRM)=0 then raise;end if;end;
end $$;
insert into public.post_media(id,owner_name,storage_path,position) values(1,'alice','alice/post/0.jpg',0);
update public.post_media set position=1 where id=1;
do $$ begin
 if (select position from public.post_media where id=1)<>1 then raise exception 'Allowed owner edit failed';end if;
 begin update public.post_media set mirror_revision='sharp-v2:'||repeat('a',64) where id=1;raise exception 'Owner forged update marker';exception when insufficient_privilege then if position('server managed' in SQLERRM)=0 then raise;end if;end;
end $$;
reset role;
set local role service_role;
insert into public.post_media values(2,'alice','alice/post/2.jpg',0,'sharp-v2:'||repeat('b',64));
update public.post_media set mirror_revision='sharp-v2:'||repeat('a',64) where id=1;
do $$ begin
 if (select mirror_revision from public.post_media where id=1) is distinct from 'sharp-v2:'||repeat('a',64) then raise exception 'Service certificate missing';end if;
 begin update public.post_media set mirror_revision='invalid' where id=1;raise exception 'Bad marker format accepted';exception when check_violation then null;end;
end $$;
reset role;
set local role authenticated;
do $$ begin
 begin update public.post_media set mirror_revision=null where id=1;raise exception 'Owner erased certificate';exception when insufficient_privilege then if position('server managed' in SQLERRM)=0 then raise;end if;end;
end $$;
update public.post_media set position=2 where id=1;
do $$ begin if (select mirror_revision from public.post_media where id=1) is null then raise exception 'Ordinary edit erased certificate';end if;end $$;
update public.post_media set storage_path='alice/post/1.jpg' where id=1;
do $$ begin if (select mirror_revision from public.post_media where id=1) is not null then raise exception 'Path change retained certificate';end if;end $$;
reset role;
set local role anon;
do $$ begin
 begin insert into public.post_media values(3,'alice','alice/post/3.jpg',0,'sharp-v2:'||repeat('a',64));raise exception 'Anonymous marker accepted';exception when insufficient_privilege then if position('server managed' in SQLERRM)=0 then raise;end if;end;
end $$;
reset role;
insert into public.profiles values('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
set local test.avatar_owner='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$ begin
 begin perform public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');raise exception 'Ordinary role admitted privileged cleanup';exception when insufficient_privilege then null;end;
end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001',null);raise exception 'Anonymous role admitted privileged cleanup';exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ begin if exists(select 1 from public.jobs) or (select avatar_media_id from public.profiles) is distinct from '20000000-0000-4000-8000-000000000001'::uuid then raise exception 'Denied admission changed state';end if;end $$;
set local role service_role;
do $$ begin begin perform public.set_avatar_with_cleanup(null,null);raise exception 'Missing owner admitted';exception when insufficient_privilege then null;end;end $$;
select public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
reset role;
do $$ begin
 if (select avatar_media_id from public.profiles) is distinct from '30000000-0000-4000-8000-000000000001'::uuid then raise exception 'Avatar replacement missing';end if;
 if not exists(select 1 from public.jobs where post_id is null and kind='media_cleanup' and payload->>'owner_id'='10000000-0000-4000-8000-000000000001' and payload->>'avatar_media_id'='20000000-0000-4000-8000-000000000001') then raise exception 'Old avatar cleanup missing';end if;
end $$;
alter table public.jobs add constraint reject_avatar_job check(kind<>'media_cleanup') not valid;
set local role service_role;
do $$ begin
 begin perform public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001',null);raise exception 'Expected queue failure';exception when check_violation then null;end;
end $$;
reset role;
do $$ begin
 if (select avatar_media_id from public.profiles) is distinct from '30000000-0000-4000-8000-000000000001'::uuid then raise exception 'Queue failure lost avatar reference';end if;
end $$;
alter table public.jobs drop constraint reject_avatar_job;
set local role service_role;
select public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001',null);
select public.set_avatar_with_cleanup('10000000-0000-4000-8000-000000000001',null);
reset role;
do $$ begin
 if (select avatar_media_id from public.profiles) is not null or (select count(*) from public.jobs)<>2 then raise exception 'Avatar delete or idempotence failed';end if;
end $$;
select 'GUARD_CASES_PASS';
rollback;`;
 const result=spawnSync('/usr/pgsql-17/bin/psql',['-X',process.env.PHOTO_MIRROR_TEST_DB_URL,'-At'],{input:sql,encoding:'utf8',timeout:30000,env:{PATH:process.env.PATH,LANG:'C.UTF-8'}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/GUARD_CASES_PASS/);
});
test('existing publisher definitions never accept or copy mirror readiness from a caller',()=>{
 const dir=new URL('../../supabase/migrations/',import.meta.url);
 for(const name of readdirSync(dir).filter(name=>/^\d{4}_.*\.sql$/.test(name)&&name<'0108_')){
  const sql=readFileSync(new URL(name,dir),'utf8');assert.doesNotMatch(sql,/\bmirror_revision\b/,name);
  for(const match of sql.matchAll(/insert\s+into\s+(?:public\.)?post_media\b/gi)){const columns=sql.slice(match.index+match[0].length).match(/^\s*\(([^)]*)\)/);assert.ok(columns,'Publisher must name columns: '+name);assert.doesNotMatch(columns[1],/mirror_revision/i);}
 }
 const publisher=readFileSync(new URL('../../supabase/migrations/0023_photo_publication.sql',import.meta.url),'utf8');
 assert.match(publisher,/insert into public\.post_media\(post_id,storage_path,position,width,height,phash\)/);
});
