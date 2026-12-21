-- #1468 rollback. Deploy app code without opened-state Reports UI before applying.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

drop function if exists public.admin_read_photo_thumb(uuid,uuid,uuid);
drop function if exists public.admin_read_report(uuid,uuid);
drop function if exists public.admin_mark_meal_report_opened(uuid,uuid);
drop function if exists public.admin_unopened_meal_report_count(uuid);

create or replace function public.admin_read_reports(p_actor uuid,p_post_id uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 25)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'post_id',r.post_id,'user_id',r.user_id,'kind',r.kind,'reason',r.reason,'note',r.note,'target_item_id',r.target_item_id,'created_at',r.created_at,'mail_state',o.state,'mail_attempts',o.attempts,'completed_at',o.completed_at)order by r.created_at desc,r.id desc),'[]')into result from(select *from public.meal_reports where public.photo_screen_report_allows(post_id,p_actor)and(p_post_id is null or post_id=p_post_id)and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1)r join public.meal_report_outbox o on o.id=r.outbox_id;
 return result;
end$$;
revoke all on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)from public,anon,authenticated;
grant execute on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)to service_role;

drop index if exists public.meal_reports_unopened;
alter table public.meal_reports drop column if exists opened_by;
alter table public.meal_reports drop column if exists opened_at;

notify pgrst,'reload schema';
commit;