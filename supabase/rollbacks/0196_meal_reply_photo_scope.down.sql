-- #1917 rollback: deploy app without reply photo scope before applying.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

create or replace function public.add_meal_reply(p_post_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid(); reply uuid;
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_body is null or char_length(p_body) not between 1 and 1000 or p_body !~ '[^[:space:]]' then
  raise exception 'Invalid comment' using errcode='22023';
 end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 insert into public.post_replies(post_id,user_id,body) values(p_post_id,actor,p_body) returning id into reply;
 return reply;
end $$;

create or replace function public.read_meal_replies(p_post_id uuid,p_after_at timestamptz,p_after_id uuid,p_limit integer)
returns table(id uuid,handle text,body text,created_at timestamptz,can_delete boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_limit is null or p_limit not between 1 and 51 or (p_after_at is null)<>(p_after_id is null) then
  raise exception 'Invalid comment page' using errcode='22023';
 end if;
 return query select r.id,profile.handle,r.body,r.created_at,(r.user_id=actor or p.user_id=actor)
 from public.post_replies r join public.posts p on p.id=r.post_id
 join public.profiles profile on profile.id=r.user_id
 where r.post_id=p_post_id
   and (p_after_at is null or (r.created_at,r.id)>(p_after_at,p_after_id))
 order by r.created_at,r.id limit p_limit;
end $$;

drop function if exists public.read_meal_reply_media_ids(uuid);
drop function if exists public.add_meal_reply(uuid,text,uuid);

revoke all on function public.add_meal_reply(uuid,text) from public,anon;
grant execute on function public.add_meal_reply(uuid,text) to authenticated;

drop index if exists public.post_replies_media_id_idx;
alter table public.post_replies drop column if exists media_id;

notify pgrst,'reload schema';
commit;