-- #1468: owner Reports list — opened state and count of reports not yet opened.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

alter table public.meal_reports add column if not exists opened_at timestamptz;
alter table public.meal_reports add column if not exists opened_by uuid references auth.users(id) on delete set null;
create index if not exists meal_reports_unopened on public.meal_reports(created_at desc) where opened_at is null;

create or replace function public.admin_read_reports(p_actor uuid,p_post_id uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 25)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'post_id',r.post_id,'user_id',r.user_id,'handle',pr.handle,'kind',r.kind,'reason',r.reason,'note',r.note,'target_item_id',r.target_item_id,'created_at',r.created_at,'mail_state',o.state,'mail_attempts',o.attempts,'completed_at',o.completed_at,'opened_at',r.opened_at,'meal_caption',coalesce(p.caption,''),'meal_deleted',(p.id is null or p.deleted_at is not null),'meal_owner_id',p.user_id,'meal_photo_id',(select m.id from public.post_media m where m.post_id=r.post_id and m.kind='photo' order by m.position,m.id limit 1))order by r.created_at desc,r.id desc),'[]')into result from(select *from public.meal_reports where public.photo_screen_report_allows(post_id,p_actor)and(p_post_id is null or post_id=p_post_id)and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1)r join public.meal_report_outbox o on o.id=r.outbox_id left join public.profiles pr on pr.id=r.user_id left join public.posts p on p.id=r.post_id;
 return result;
end$$;
revoke all on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)from public,anon,authenticated;
grant execute on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer) to service_role;

create or replace function public.admin_unopened_meal_report_count(p_actor uuid) returns bigint
language plpgsql security definer set search_path=public,pg_temp as $$
declare result bigint;begin
 -- Badge count: check the admin/owner role without writing an audit row per page view.
 perform public.require_admin_actor(p_actor);
 select count(*) into result from public.meal_reports r where r.opened_at is null and public.photo_screen_report_allows(r.post_id,p_actor);
 return result;
end$$;
revoke all on function public.admin_unopened_meal_report_count(uuid) from public,anon,authenticated;
grant execute on function public.admin_unopened_meal_report_count(uuid) to service_role;

create or replace function public.admin_mark_meal_report_opened(p_actor uuid,p_report_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed int;begin
 if p_report_id is null then raise exception 'Unavailable' using errcode='22023'; end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_report_id);
 update public.meal_reports set opened_at=coalesce(opened_at,clock_timestamp()),opened_by=coalesce(opened_by,p_actor)
  where id=p_report_id and public.photo_screen_report_allows(post_id,p_actor);
 get diagnostics changed=row_count;
 return changed>0;
end$$;
revoke all on function public.admin_mark_meal_report_opened(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_mark_meal_report_opened(uuid,uuid) to service_role;


create or replace function public.admin_read_report(p_actor uuid,p_report_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; pid uuid;begin
 if p_report_id is null then raise exception 'Unavailable' using errcode='22023'; end if;
 perform public.require_admin_actor(p_actor);
 select post_id into pid from public.meal_reports where id=p_report_id;
 if pid is null then return null; end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_report_id);
 select jsonb_build_object('id',r.id,'post_id',r.post_id,'user_id',r.user_id,'handle',pr.handle,'kind',r.kind,'reason',r.reason,'note',r.note,'target_item_id',r.target_item_id,'created_at',r.created_at,'opened_at',r.opened_at,'snapshot',r.snapshot,'meal_caption',coalesce(p.caption,''),'meal_deleted',(p.id is null or p.deleted_at is not null),'meal_owner_id',p.user_id,'meal_photo_id',(select m.id from public.post_media m where m.post_id=r.post_id and m.kind='photo' order by m.position,m.id limit 1))
  into result from public.meal_reports r left join public.profiles pr on pr.id=r.user_id left join public.posts p on p.id=r.post_id
  where r.id=p_report_id and public.photo_screen_report_allows(r.post_id,p_actor);
 return result;
end$$;
revoke all on function public.admin_read_report(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_read_report(uuid,uuid) to service_role;

create or replace function public.admin_read_photo_thumb(p_actor uuid,p_post uuid,p_media uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare photo jsonb;
begin
 perform public.require_admin_actor(p_actor);
 select jsonb_build_object('storage_path',m.storage_path)
  into photo
  from public.post_media m
  join public.posts p on p.id=m.post_id
  where p.id=p_post and p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
   and m.id=p_media and m.kind='photo';
 if photo is null then raise exception 'Unavailable' using errcode='42501'; end if;
 return photo;
end$$;
revoke all on function public.admin_read_photo_thumb(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_read_photo_thumb(uuid,uuid,uuid) to service_role;

notify pgrst,'reload schema';
commit;
