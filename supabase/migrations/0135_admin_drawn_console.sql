-- Round27: existing recorded facts only; private, audited, read-only projections.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create function public.admin_console_errors(p_from timestamptz,p_until timestamptz) returns table(id uuid,user_id uuid,post_id uuid,at timestamptz,area text,code text)
language sql stable security definer set search_path=public,pg_temp as $$
 select j.id,p.user_id,p.id,coalesce(j.finished_at,j.started_at,j.created_at),j.kind,
 case when j.error ~ '^(fdc|meta):' then substring(j.error from '^(fdc|meta):')||coalesce(' '||substring(j.error from E'\\mfailed with ([0-9]{3})[.]?$'),'') end
 from public.jobs j join public.posts p on p.id=j.post_id where j.status='error' and p.deleted_at is null and coalesce(j.finished_at,j.started_at,j.created_at)>=p_from and coalesce(j.finished_at,j.started_at,j.created_at)<=p_until
 union all select c.id,p.user_id,p.id,c.started_at,c.kind,
 case when c.kind in('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','mext') then c.kind||coalesce(' '||substring(c.error from E'\\(status ([0-9]{3})\\)$'),'') end
 from public.model_calls c join public.posts p on p.id=c.post_id where c.error is not null and p.deleted_at is null and c.started_at>=p_from and c.started_at<=p_until
 union all select f.id,f.user_id,f.post_id,f.created_at,'upload','upload' from public.upload_failures f left join public.posts p on p.id=f.post_id where f.created_at>=p_from and f.created_at<=p_until and(f.post_id is null or(p.user_id=f.user_id and p.deleted_at is null))
$$;
revoke all on function public.admin_console_errors(timestamptz,timestamptz) from public,anon,authenticated,service_role;
create function public.admin_console_people(p_actor uuid,p_filter text,p_search text,p_page integer,p_zone text,p_now timestamptz) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_filter not in('joined','active','errors','everyone') or p_filter is null or p_search is null or length(p_search)>120 or p_page is null or p_page<1 or p_page>100000 or p_now is null or not exists(select 1 from pg_timezone_names where name=p_zone) then raise exception 'Unavailable' using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'people');
 with errors as materialized(select *from public.admin_console_errors(p_now-interval '24 hours',p_now)), facts as materialized (
 select u.id,p.handle,u.email,u.created_at,greatest(u.last_sign_in_at,(select max(created_at)from public.posts where user_id=u.id and deleted_at is null),(select max(created_at)from public.agent_activity where user_id=u.id)) last_active,
 (select count(*)from public.posts where user_id=u.id and deleted_at is null) meals,
 (select count(*)from errors e where e.user_id=u.id) errors
 from auth.users u left join public.profiles p on p.id=u.id where u.created_at<=p_now
 ), filtered as (
 select *from facts where (p_search='' or position(lower(p_search)in lower(coalesce(handle,'')||' '||coalesce(email,'')))>0)
 and case p_filter when 'joined'then created_at>=((p_now at time zone p_zone)::date::timestamp at time zone p_zone) when 'active'then last_active>=p_now-interval '15 minutes' when 'errors'then errors>0 else true end
 ), page as(select *from filtered order by created_at desc,id limit 50 offset((p_page-1)::bigint*50))
 select jsonb_build_object('counts',jsonb_build_object('joined',(select count(*)from facts where created_at>=((p_now at time zone p_zone)::date::timestamp at time zone p_zone)),'active',(select count(*)from facts where last_active>=p_now-interval '15 minutes'),'errors',(select count(*)from facts where errors>0),'everyone',(select count(*)from facts)),
 'total',(select count(*)from filtered),'people',coalesce((select jsonb_agg(to_jsonb(page)order by created_at desc,id)from page),'[]'))into result;
 return result;
end$$;
revoke all on function public.admin_console_people(uuid,text,text,integer,text,timestamptz)from public,anon,authenticated;
grant execute on function public.admin_console_people(uuid,text,text,integer,text,timestamptz)to service_role;
create function public.admin_console_person(p_actor uuid,p_target uuid,p_posts uuid[])returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_posts is null or cardinality(p_posts)>12 then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,p_target,'person');
 with timeline as(
 select u.id,u.created_at at,'joined'kind,null::text handle from auth.users u where u.id=p_target
 union all select u.id,u.last_sign_in_at,'signin',null from auth.users u where u.id=p_target and u.last_sign_in_at is not null
 union all select f.followee_id,f.created_at,'follow',p.handle from public.follows f join public.profiles p on p.id=f.followee_id where f.follower_id=p_target
 ), entries as(select *from timeline order by at desc,id limit 50)
 select jsonb_build_object('comments',(select count(*)from public.post_comments c join public.posts p on p.id=c.post_id where p.user_id=p_target and p.deleted_at is null and c.author='user'),
 'followers',(select count(*)from public.follows where followee_id=p_target and status='accepted'),'following',(select count(*)from public.follows where follower_id=p_target and status='accepted'),
 'timeline',coalesce((select jsonb_agg(to_jsonb(entries)order by at desc,id)from entries),'[]'),
 'meals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'comments',(select count(*)from public.post_comments where post_id=p.id and author='user')))from public.posts p where p.user_id=p_target and p.deleted_at is null and p.id=any(p_posts)),'[]'))into result;
 return result;
end$$;
revoke all on function public.admin_console_person(uuid,uuid,uuid[])from public,anon,authenticated;
grant execute on function public.admin_console_person(uuid,uuid,uuid[])to service_role;
create function public.admin_console_error_page(p_actor uuid,p_page integer,p_now timestamptz)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_page is null or p_page<1 or p_page>100000 or p_now is null then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'errors');
 with errors as materialized(select min(e.id::text)::uuid id,e.user_id,case when count(distinct e.post_id)=1 then min(e.post_id::text)::uuid else null end post_id,max(e.at) at,e.area,e.code,p.handle,count(*) count from public.admin_console_errors(p_now-interval '24 hours',p_now)e join public.profiles p on p.id=e.user_id where e.at>=p_now-interval '24 hours' and e.at<=p_now group by e.user_id,p.handle,e.area,e.code),
 page as(select *from errors order by at desc,id limit 50 offset((p_page-1)::bigint*50))
 select jsonb_build_object('total',(select count(*)from errors),'errors',coalesce((select jsonb_agg(to_jsonb(page)order by at desc,id)from page),'[]'))into result;return result;
end$$;
revoke all on function public.admin_console_error_page(uuid,integer,timestamptz)from public,anon,authenticated;
grant execute on function public.admin_console_error_page(uuid,integer,timestamptz)to service_role;
notify pgrst,'reload schema';
commit;
