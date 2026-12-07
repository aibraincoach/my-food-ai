-- DRAFT ONLY — no migration number allocated; NOT an executable apply packet.
-- Planner assigns the next free number at apply turn after live/main/open-PR checks.
-- App candidate depends on this schema. No change to meal/share/link DTOs or 0094 RLS.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

alter table public.profiles add column display_name text;
alter table public.profiles add constraint profiles_display_name_valid check (
 display_name is null or (char_length(display_name) between 1 and 80 and display_name !~ '[[:cntrl:]]')
);
create function public.normalize_profile_display_name() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 -- Match JavaScript trim's whitespace set, including Japanese ideographic space.
 new.display_name:=nullif(btrim(new.display_name,E' \t\n\r\f\013'||U&'\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'),'');
 return new;
end $$;
revoke all on function public.normalize_profile_display_name() from public,anon,authenticated;
create trigger normalize_profile_display_name before insert or update of display_name on public.profiles
 for each row execute function public.normalize_profile_display_name();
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
revoke all on function public.set_my_display_name(text) from public,anon,authenticated,service_role;
grant execute on function public.set_my_display_name(text) to authenticated;

-- Fail closed if the live bodies differ from 0094. Packet must compare exact
-- pg_get_functiondef/ACL snapshots too; this draft does not prove live state.
do $$begin if (select md5(prosrc) from pg_proc where oid='public.search_social_people(text)'::regprocedure) is distinct from '2afd7e3407044c8e63ccff9edd6f9ab2' then raise exception 'Source body changed: search_social_people';end if;end$$;
do $$begin if (select md5(prosrc) from pg_proc where oid='public.social_person(text)'::regprocedure) is distinct from '57c0455a37c66d1824ad2292a46bd0dd' then raise exception 'Source body changed: social_person';end if;end$$;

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
revoke all on function public.search_social_people(text),public.social_person(text) from public,anon,authenticated;
grant execute on function public.search_social_people(text),public.social_person(text) to authenticated;
notify pgrst,'reload schema';
commit;
