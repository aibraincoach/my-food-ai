-- #1917 rollback: deploy app without photo-scoped owner comments / app-open notify guard first.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

create or replace function public.claim_due_meal_group_notification() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare picked uuid; r public.meal_group_questions%rowtype;
begin
 select q.id into picked from public.meal_group_questions q
  join public.profiles p on p.id = q.user_id
  where p.group_notify is true and q.sent_at is null and q.answered_at is null and q.due_at <= clock_timestamp()
   and q.created_at <= clock_timestamp() - interval '30 minutes'
   and cardinality(q.post_ids) >= 3
   and not exists (select 1 from public.meal_group_posts gp where gp.post_id = any (q.post_ids))
   and not exists (select 1 from public.meal_group_dismissals d where d.user_id = q.user_id and d.anchor_post_id = q.anchor_post_id)
   and not exists (select 1 from public.posts x where x.id = any (q.post_ids) and (x.deleted_at is not null or x.status <> 'ready'))
   and q.push_outcome is null
   and q.push_attempts < 3
   and (q.send_claimed_at is null or q.send_claimed_at < clock_timestamp() - interval '15 minutes')
  order by q.due_at, q.id
  for update of q skip locked
  limit 1;
 if picked is null then return null; end if;
 update public.meal_group_questions q
  set send_claimed_at = clock_timestamp(), updated_at = clock_timestamp()
  where q.id = picked and q.sent_at is null
  returning q.* into r;
 if not found then return null; end if;
 return jsonb_build_object(
  'id', r.id, 'user_id', r.user_id, 'anchor_post_id', r.anchor_post_id,
  'post_ids', to_jsonb(r.post_ids), 'last_photo_at', r.last_photo_at, 'due_at', r.due_at);
end $$;

create or replace function public.append_post_comment(p_post_id uuid,p_user_id uuid,p_text text)
returns public.post_comments language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.post_comments;
begin
 perform 1 from public.posts where id=p_post_id and user_id=p_user_id for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_text is null or length(btrim(p_text))=0 or length(p_text)>4000 then raise exception 'Invalid comment' using errcode='22023'; end if;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'user',btrim(p_text)) returning * into result;
 if (select analysis_initialized_at is null from public.posts where id=p_post_id)
  and exists (select 1 from public.jobs j where j.post_id=p_post_id and j.kind='analyze'
    and j.status in ('queued','running') and j.error='fdc: unavailable') then
  return result;
 end if;
 insert into public.jobs(post_id,kind,priority,status)
 select p_post_id,'correct',100,'queued' where not exists (
  select 1 from public.jobs where post_id=p_post_id and kind='correct' and
   (status='queued' or (status='running' and not coalesce((payload->>'correction_applied')::boolean,false)))
 );
 update public.posts set status='queued',fail_reason=null where id=p_post_id;
 return result;
end $$;
revoke all on function public.append_post_comment(uuid,uuid,text) from public,anon;
grant execute on function public.append_post_comment(uuid,uuid,text) to service_role;
drop function if exists public.append_post_comment(uuid,uuid,text,uuid);

drop function if exists public.touch_app_presence();
drop index if exists public.post_comments_media_id_idx;
alter table public.post_comments drop column if exists media_id;
alter table public.profiles drop column if exists app_open_at;

notify pgrst,'reload schema';
commit;