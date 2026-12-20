-- #1810 Part 2: changing visibility on a grouped meal changes every photo in
-- it, all or none (atomic). A single post keeps the same behavior.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.set_meal_visibility(p_post_id uuid,p_visibility text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); gid uuid; total int; changed int;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_post_id is null or p_visibility is null or p_visibility not in ('only_me','followers','everyone') then
  raise exception 'Invalid visibility' using errcode='22023';
 end if;
 perform 1 from public.posts where id=p_post_id and user_id=uid and deleted_at is null for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=uid;
 if gid is null then
  update public.posts set visibility=p_visibility where id=p_post_id and user_id=uid;
  return jsonb_build_object('id',p_post_id,'visibility',p_visibility,'updated',1);
 end if;
 -- Lock every member in a stable order, then update all or raise (rollback).
 perform 1 from public.posts p join public.meal_group_posts gp on gp.post_id=p.id
  where gp.group_id=gid and p.user_id=uid order by p.id for update of p;
 select count(*) into total from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
  where gp.group_id=gid and p.user_id=uid and p.deleted_at is null;
 if total<2 then raise exception 'Meal unavailable' using errcode='42501'; end if;
 update public.posts p set visibility=p_visibility
  from public.meal_group_posts gp
  where gp.group_id=gid and p.id=gp.post_id and p.user_id=uid and p.deleted_at is null;
 get diagnostics changed=row_count;
 if changed<>total then raise exception 'Meal unavailable' using errcode='42501'; end if;
 return jsonb_build_object('id',p_post_id,'visibility',p_visibility,'updated',changed);
end $$;
revoke all on function public.set_meal_visibility(uuid,text) from public,anon,authenticated;
grant execute on function public.set_meal_visibility(uuid,text) to authenticated;

notify pgrst,'reload schema';
commit;
