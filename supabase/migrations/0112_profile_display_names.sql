-- #1561: optional profile display names; assigned 0112 on current main.
-- Schema first, exact readback second, compatible app deployment last.
-- No changes to meal/share/link DTOs, profile RLS or existing constraints.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Capture actual catalog metadata BEFORE any destructive replacement. The
-- separate reviewed/pinned external preflight remains mandatory for restore.
create temporary table mfa1561_forward_snapshot(payload jsonb not null) on commit drop;
insert into pg_temp.mfa1561_forward_snapshot
with targets(signature) as(values('public.search_social_people(text)'),('public.social_person(text)')),
f as(select t.signature,p.*,pg_get_userbyid(p.proowner) as owner_name
 from targets t join pg_proc p on p.oid=to_regprocedure(t.signature))
select jsonb_build_object(
 'functions',coalesce((select jsonb_agg(jsonb_build_object(
  'signature',f.signature,'owner',f.owner_name,'definition',pg_get_functiondef(f.oid),
  'definitionMd5',md5(pg_get_functiondef(f.oid)),'sourceMd5',md5(f.prosrc),'rawAcl',f.proacl::text,
  'acl',coalesce((select jsonb_agg(jsonb_build_object('grantor',g.rolname,
    'grantee',case when a.grantee=0 then 'PUBLIC' else r.rolname end,
    'isPublic',a.grantee=0,'privilege',a.privilege_type,'grantable',a.is_grantable)
    order by g.rolname,case when a.grantee=0 then 'PUBLIC' else r.rolname end,a.privilege_type,a.is_grantable)
    from aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
    join pg_roles g on g.oid=a.grantor left join pg_roles r on r.oid=a.grantee),'[]'::jsonb)
 ) order by f.signature) from f),'[]'::jsonb),
 'defaultPrivileges',(select coalesce(jsonb_agg(jsonb_build_object('owner',pg_get_userbyid(a.defaclrole),
  'namespace',coalesce(n.nspname,'GLOBAL'),'rawAcl',a.defaclacl::text) order by a.defaclrole,a.defaclnamespace),'[]'::jsonb)
  from pg_default_acl a left join pg_namespace n on n.oid=a.defaclnamespace
  where a.defaclobjtype='f' and (a.defaclnamespace=0 or n.nspname='public')),
 'dependencies',(select coalesce(jsonb_agg(jsonb_build_object(
  'direction',case when d.refclassid='pg_proc'::regclass and d.refobjid in(select oid from f) then 'inbound' else 'outbound' end,
  'dependent',pg_describe_object(d.classid,d.objid,d.objsubid),
  'referenced',pg_describe_object(d.refclassid,d.refobjid,d.refobjsubid),'kind',d.deptype,
  'blocksDrop',(d.refclassid='pg_proc'::regclass and d.refobjid in(select oid from f)) or d.deptype='e')
  order by d.classid,d.objid,d.refclassid,d.refobjid),'[]'::jsonb)
  from pg_depend d where (d.refclassid='pg_proc'::regclass and d.refobjid in(select oid from f))
    or (d.classid='pg_proc'::regclass and d.objid in(select oid from f)))
);
-- No invented observed hashes: these two constants are the known0094source.
do $$declare snap jsonb;fn jsonb;begin
 select payload into strict snap from pg_temp.mfa1561_forward_snapshot;
 if jsonb_array_length(snap->'functions')<>2 then raise exception 'MFA1561 missing RPC baseline';end if;
 for fn in select value from jsonb_array_elements(snap->'functions') loop
  if fn->>'sourceMd5' is distinct from (case fn->>'signature'
   when 'public.search_social_people(text)' then '2afd7e3407044c8e63ccff9edd6f9ab2'
   when 'public.social_person(text)' then '57c0455a37c66d1824ad2292a46bd0dd'
   else null end) then raise exception 'MFA1561 source body changed';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(snap->'dependencies') d where (d->>'blocksDrop')::boolean) then
  raise exception 'MFA1561 dependent RPC objects require planner reconciliation' using errcode='2BP01';
 end if;
end$$;

alter table public.profiles add column display_name text;
alter table public.profiles add constraint profiles_display_name_valid check (
 display_name is null or (char_length(display_name) between 1 and 80 and display_name collate "C" !~ U&'[\0001-\001f\007f-\009f\061c\200e-\200f\202a-\202e\2066-\2069\2028\2029]')
);
create function public.normalize_profile_display_name() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 -- Match JavaScript trim's whitespace set, including Japanese ideographic space.
 new.display_name:=nullif(btrim(new.display_name,E' \t\n\r\f\013'||U&'\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'),'');
 return new;
end $$;
-- Existing owner-only RLS and 0100 role immutability remain unchanged.
grant select(display_name),update(display_name) on public.profiles to authenticated;
create function public.set_my_display_name(p_name text) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare saved text;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 update public.profiles set display_name=p_name where id=auth.uid() returning display_name into saved;
 if not found then raise exception 'Profile not found' using errcode='P0002';end if;
 return jsonb_build_object('display_name',saved);
end $$;

-- New functions are least privilege even if CREATE FUNCTION default ACLs
-- grant arbitrary extra roles. Keep only creator-owner rights; setter then
-- gets authenticated EXECUTE. The trigger helper gets no client execution.
do $$declare f record;a record;target text;begin
 for f in select p.oid,p.proowner from pg_proc p where p.oid in(
  'public.set_my_display_name(text)'::regprocedure,'public.normalize_profile_display_name()'::regprocedure) loop
  for a in select distinct x.grantee,r.rolname from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
   left join pg_roles r on r.oid=x.grantee where p.oid=f.oid and x.grantee<>f.proowner loop
   target:=case when a.grantee=0 then 'PUBLIC' else quote_ident(a.rolname) end;
   execute format('revoke all privileges on function %s from %s',f.oid::regprocedure,target);
  end loop;
 end loop;
end$$;
grant execute on function public.set_my_display_name(text) to authenticated;
create trigger normalize_profile_display_name before insert or update of display_name on public.profiles
 for each row execute function public.normalize_profile_display_name();

-- Recheck full definition/owner immediately before DROP; never use CASCADE.
do $$declare fn jsonb;actual_acl jsonb;begin
 select value into strict fn from pg_temp.mfa1561_forward_snapshot s,
  lateral jsonb_array_elements(s.payload->'functions') where value->>'signature'='public.search_social_people(text)';
 select coalesce(jsonb_agg(jsonb_build_object('grantor',g.rolname,
  'grantee',case when a.grantee=0 then 'PUBLIC' else r.rolname end,'isPublic',a.grantee=0,
  'privilege',a.privilege_type,'grantable',a.is_grantable)
  order by g.rolname,case when a.grantee=0 then 'PUBLIC' else r.rolname end,a.privilege_type,a.is_grantable),'[]'::jsonb)
 into actual_acl from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 join pg_roles g on g.oid=a.grantor left join pg_roles r on r.oid=a.grantee where p.oid=to_regprocedure('public.search_social_people(text)');
 if actual_acl is distinct from fn->'acl' then raise exception 'MFA1561 RPC ACL changed since snapshot';end if;
 if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid=to_regprocedure('public.search_social_people(text)')) is distinct from fn->>'definitionMd5'
  or (select pg_get_userbyid(proowner) from pg_proc where oid=to_regprocedure('public.search_social_people(text)')) is distinct from fn->>'owner' then
  raise exception 'MFA1561 RPC changed since snapshot';
 end if;
 if exists(select 1 from pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=to_regprocedure('public.search_social_people(text)')) then
  raise exception 'MFA1561 dependent RPC objects require planner reconciliation' using errcode='2BP01';
 end if;
end$$;
drop function public.search_social_people(text);
create function public.search_social_people(p_query text)
returns table(handle text,avatar_url text,display_name text)
language plpgsql security definer set search_path=public,pg_temp as $$
declare viewer uuid:=auth.uid(); query text:=btrim(p_query); escaped text;
  bucket timestamptz:=date_trunc('minute',clock_timestamp());
begin
  if viewer is null then return;end if;
  if query is null or char_length(query) not between 1 and 80 then
    raise exception 'Search requires 1 to 80 characters' using errcode='22023';
  end if;
  insert into public.social_search_hits(user_id,minute,hits) values(viewer,bucket,1)
    on conflict(user_id) do update set minute=excluded.minute,
      hits=case when social_search_hits.minute=excluded.minute
        then social_search_hits.hits+1 else 1 end
    where social_search_hits.minute<>excluded.minute or social_search_hits.hits<30;
  if not found then raise exception 'Search limit reached' using errcode='PT429';end if;
  escaped:=replace(replace(replace(lower(query),chr(92),chr(92)||chr(92)),
    '%',chr(92)||'%'),'_',chr(92)||'_');
  return query select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,p.display_name
    from public.profiles p
    where (lower(p.handle) like '%'||escaped||'%' escape chr(92)
      or lower(p.display_name) like '%'||escaped||'%' escape chr(92))
    order by case when p.handle=query then 0
      when lower(p.handle)=lower(query) then 1
      when lower(p.handle) like escaped||'%' escape chr(92) then 2 else 3 end,
      p.handle collate "C"
    limit 20;
end $$;

-- Recheck full definition/owner immediately before DROP; never use CASCADE.
do $$declare fn jsonb;actual_acl jsonb;begin
 select value into strict fn from pg_temp.mfa1561_forward_snapshot s,
  lateral jsonb_array_elements(s.payload->'functions') where value->>'signature'='public.social_person(text)';
 select coalesce(jsonb_agg(jsonb_build_object('grantor',g.rolname,
  'grantee',case when a.grantee=0 then 'PUBLIC' else r.rolname end,'isPublic',a.grantee=0,
  'privilege',a.privilege_type,'grantable',a.is_grantable)
  order by g.rolname,case when a.grantee=0 then 'PUBLIC' else r.rolname end,a.privilege_type,a.is_grantable),'[]'::jsonb)
 into actual_acl from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 join pg_roles g on g.oid=a.grantor left join pg_roles r on r.oid=a.grantee where p.oid=to_regprocedure('public.social_person(text)');
 if actual_acl is distinct from fn->'acl' then raise exception 'MFA1561 RPC ACL changed since snapshot';end if;
 if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid=to_regprocedure('public.social_person(text)')) is distinct from fn->>'definitionMd5'
  or (select pg_get_userbyid(proowner) from pg_proc where oid=to_regprocedure('public.social_person(text)')) is distinct from fn->>'owner' then
  raise exception 'MFA1561 RPC changed since snapshot';
 end if;
 if exists(select 1 from pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=to_regprocedure('public.social_person(text)')) then
  raise exception 'MFA1561 dependent RPC objects require planner reconciliation' using errcode='2BP01';
 end if;
end$$;
drop function public.social_person(text);
create function public.social_person(p_handle text)
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text,display_name text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
 if auth.uid() is null then return;end if;
 person:=public.resolve_social_handle(p_handle);if person is null then return;end if;
 return query select p.handle,case when p.avatar_media_id is null then null
   else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
   c.followers,c.following,c.meals,case when person=auth.uid() then 'self'
   else(select f.status from public.follows f where f.follower_id=auth.uid() and f.followee_id=person)end,p.display_name
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $$;

-- Restore original function ownership and exact effective ACL grant graph;
-- newly inherited CREATE defaults must not add service/anon/custom execution.
do $$
declare snap jsonb;fn jsonb;grant_row jsonb;pending jsonb;remaining jsonb;
 actual_acl jsonb;target text;target_oid oid;apply_role text:=current_user;
 grant_target text;progress boolean;round_count integer;defaults_now jsonb;
begin
 select payload into strict snap from pg_temp.mfa1561_forward_snapshot;
 for fn in select value from jsonb_array_elements(snap->'functions') loop
  target:=fn->>'signature';
  if target not in('public.search_social_people(text)','public.social_person(text)') then raise exception 'MFA1561 unexpected ACL target';end if;
  execute format('alter function %s owner to %I',target,fn->>'owner');
  target_oid:=to_regprocedure(target);
  for grant_row in
   select distinct jsonb_build_object('isPublic',a.grantee=0,'grantee',case when a.grantee=0 then 'PUBLIC' else r.rolname end)
   from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   left join pg_roles r on r.oid=a.grantee where p.oid=target_oid loop
   grant_target:=case when (grant_row->>'isPublic')::boolean then 'PUBLIC' else quote_ident(grant_row->>'grantee') end;
   execute format('revoke all privileges on function %s from %s',target,grant_target);
  end loop;
  pending:=fn->'acl';round_count:=0;
  while jsonb_array_length(pending)>0 loop
   remaining:='[]'::jsonb;progress:=false;round_count:=round_count+1;
   if round_count>100 then raise exception 'MFA1561 ACL grant dependency bound exceeded';end if;
   for grant_row in select value from jsonb_array_elements(pending) loop
    if grant_row->>'privilege'<>'EXECUTE' then raise exception 'MFA1561 unexpected ACL privilege';end if;
    if grant_row->>'grantor'=fn->>'owner'
     or has_function_privilege((grant_row->>'grantor')::name,target_oid,'EXECUTE WITH GRANT OPTION') then
     grant_target:=case when (grant_row->>'isPublic')::boolean then 'PUBLIC' else quote_ident(grant_row->>'grantee') end;
     execute format('set local role %I',grant_row->>'grantor');
     execute format('grant execute on function %s to %s%s',target,grant_target,
       case when (grant_row->>'grantable')::boolean then ' with grant option' else '' end);
     execute format('set local role %I',apply_role);
     progress:=true;
    else remaining:=remaining||jsonb_build_array(grant_row);
    end if;
   end loop;
   if not progress then raise exception 'MFA1561 cannot restore captured ACL grant graph';end if;
   pending:=remaining;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('grantor',g.rolname,
   'grantee',case when a.grantee=0 then 'PUBLIC' else r.rolname end,'isPublic',a.grantee=0,
   'privilege',a.privilege_type,'grantable',a.is_grantable)
   order by g.rolname,case when a.grantee=0 then 'PUBLIC' else r.rolname end,a.privilege_type,a.is_grantable),'[]'::jsonb)
   into actual_acl from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   join pg_roles g on g.oid=a.grantor left join pg_roles r on r.oid=a.grantee where p.oid=target_oid;
  if actual_acl is distinct from fn->'acl'
   or (select pg_get_userbyid(proowner) from pg_proc where oid=target_oid) is distinct from fn->>'owner' then
   raise exception 'MFA1561 restored owner/effective ACL differs';
  end if;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('owner',pg_get_userbyid(a.defaclrole),
  'namespace',coalesce(n.nspname,'GLOBAL'),'rawAcl',a.defaclacl::text) order by a.defaclrole,a.defaclnamespace),'[]'::jsonb)
  into defaults_now from pg_default_acl a left join pg_namespace n on n.oid=a.defaclnamespace
  where a.defaclobjtype='f' and (a.defaclnamespace=0 or n.nspname='public');
 if defaults_now is distinct from snap->'defaultPrivileges' then raise exception 'MFA1561 function default privileges changed';end if;
 if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='public.set_my_display_name(text)'::regprocedure
   and a.grantee not in(p.proowner,(select oid from pg_roles where rolname='authenticated'))) then
  raise exception 'MFA1561 setter has unexpected direct execution';
 end if;
end$$;
notify pgrst,'reload schema';
commit;
