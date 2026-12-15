begin;

set local lock_timeout='1s';
set local statement_timeout='10s';

-- The owner's heart is a count. Preserve the ability to undo older likes.
create or replace function public.set_meal_like(p_post_id uuid,p_liked boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or (p_liked and (
  not public.can_view_post(p_post_id)
  or exists(select 1 from public.posts where id=p_post_id and user_id=actor)
 )) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_liked is null then raise exception 'Invalid like' using errcode='22023';end if;
 if p_liked and not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 if p_liked then
  insert into public.post_likes(post_id,user_id)values(p_post_id,actor)
  on conflict(post_id,user_id) do nothing;
 else
  delete from public.post_likes where post_id=p_post_id and user_id=actor;
 end if;
 return p_liked;
end $$;

commit;
