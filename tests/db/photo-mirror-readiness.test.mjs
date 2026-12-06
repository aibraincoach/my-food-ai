// Disposable blank PostgreSQL database only. No application tables may exist.
// This rehearses 0099's guard and RLS boundary; it does not replay publication.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const migration=readFileSync(new URL('../../supabase/migrations/0099_photo_mirror_readiness.sql',import.meta.url),'utf8');
test('mirror readiness is certified by the service, never the owner',{skip:!process.env.PHOTO_MIRROR_TEST_DB_URL},()=>{
 const sql=`\\set ON_ERROR_STOP on
begin;
set local statement_timeout='5s';set local lock_timeout='1s';
do $$ begin if to_regclass('public.post_media') is not null then raise exception 'Blank database required'; end if; end $$;
create role mirror_owner;
create role authenticated;
create role anon;
create role service_role bypassrls;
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
select 'GUARD_CASES_PASS';
rollback;`;
 const result=spawnSync('/usr/pgsql-17/bin/psql',['-X',process.env.PHOTO_MIRROR_TEST_DB_URL,'-At'],{input:sql,encoding:'utf8',timeout:30000,env:{PATH:process.env.PATH,LANG:'C.UTF-8'}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/GUARD_CASES_PASS/);
});
test('existing publisher definitions never accept or copy mirror readiness from a caller',()=>{
 const dir=new URL('../../supabase/migrations/',import.meta.url);
 for(const name of readdirSync(dir).filter(name=>/^\d{4}_.*\.sql$/.test(name)&&name<'0099_')){
  const sql=readFileSync(new URL(name,dir),'utf8');assert.doesNotMatch(sql,/\bmirror_revision\b/,name);
  for(const match of sql.matchAll(/insert\s+into\s+(?:public\.)?post_media\b/gi)){const columns=sql.slice(match.index+match[0].length).match(/^\s*\(([^)]*)\)/);assert.ok(columns,'Publisher must name columns: '+name);assert.doesNotMatch(columns[1],/mirror_revision/i);}
 }
 const publisher=readFileSync(new URL('../../supabase/migrations/0023_photo_publication.sql',import.meta.url),'utf8');
 assert.match(publisher,/insert into public\.post_media\(post_id,storage_path,position,width,height,phash\)/);
});
