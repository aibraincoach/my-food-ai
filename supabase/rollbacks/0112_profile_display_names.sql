-- #1561 preserving-names rollback. Deploy the compatible old app first.
-- Restores the exact0094 RPC bodies with the current captured owner/ACL graph.
-- Names, normalization and constraints remain; the setter is disabled to callers.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Capture the current metadata before replacement. Unknown bodies or
-- dependent objects are refused by this rollback transaction.
create temporary table mfa1561_rollback_snapshot(payload jsonb not null) on commit drop;
insert into pg_temp.mfa1561_rollback_snapshot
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
-- Refuse anything except the packaged0112 forward RPC bodies.
do $$declare snap jsonb;fn jsonb;begin
 select payload into strict snap from pg_temp.mfa1561_rollback_snapshot;
 if jsonb_array_length(snap->'functions')<>2 then raise exception 'MFA1561 missing RPC baseline';end if;
 for fn in select value from jsonb_array_elements(snap->'functions') loop
  if fn->>'sourceMd5' is distinct from (case fn->>'signature'
   when 'public.search_social_people(text)' then 'ff817df0008b7c8a63d64e4baf02f48b'
   when 'public.social_person(text)' then '6cd24f883beee25d45c64b8d6f5cebf9'
   else null end) then raise exception 'MFA1561 source body changed';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(snap->'dependencies') d where (d->>'blocksDrop')::boolean) then
  raise exception 'MFA1561 dependent RPC objects require planner reconciliation' using errcode='2BP01';
 end if;
end$$;

-- Recheck full definition/owner immediately before DROP; never use CASCADE.
do $$declare fn jsonb;actual_acl jsonb;begin
 select value into strict fn from pg_temp.mfa1561_rollback_snapshot s,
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
returns table(handle text,avatar_url text)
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
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
    from public.profiles p
    where lower(p.handle) like '%'||escaped||'%' escape chr(92)
    order by case when p.handle=query then 0
      when lower(p.handle)=lower(query) then 1
      when lower(p.handle) like escaped||'%' escape chr(92) then 2 else 3 end,
      p.handle collate "C"
    limit 20;
end $$;
-- Recheck full definition/owner immediately before DROP; never use CASCADE.
do $$declare fn jsonb;actual_acl jsonb;begin
 select value into strict fn from pg_temp.mfa1561_rollback_snapshot s,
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
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
 if auth.uid() is null then return;end if;
 person:=public.resolve_social_handle(p_handle);if person is null then return;end if;
 return query select p.handle,case when p.avatar_media_id is null then null
   else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
   c.followers,c.following,c.meals,case when person=auth.uid() then 'self'
   else(select f.status from public.follows f where f.follower_id=auth.uid() and f.followee_id=person)end
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $$;
-- Disable the setter without removing any entered name or its safeguards.
do $$declare a record;target text;begin
 for a in select distinct x.grantee,r.rolname from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
  left join pg_roles r on r.oid=x.grantee
  where p.oid='public.set_my_display_name(text)'::regprocedure and x.grantee<>p.proowner loop
  target:=case when a.grantee=0 then 'PUBLIC' else quote_ident(a.rolname) end;
  execute format('revoke all privileges on function public.set_my_display_name(text) from %s',target);
 end loop;
end$$;
-- Restore original function ownership and exact effective ACL grant graph;
-- newly inherited CREATE defaults must not add service/anon/custom execution.
do $$
declare snap jsonb;fn jsonb;grant_row jsonb;pending jsonb;remaining jsonb;
 actual_acl jsonb;target text;target_oid oid;apply_role text:=current_user;
 grant_target text;progress boolean;round_count integer;defaults_now jsonb;
begin
 select payload into strict snap from pg_temp.mfa1561_rollback_snapshot;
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
   and a.grantee<>p.proowner) then
  raise exception 'MFA1561 setter has unexpected direct execution';
 end if;
end$$;
notify pgrst,'reload schema';
commit;
