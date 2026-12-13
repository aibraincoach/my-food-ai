-- Round27: existing recorded facts only; private, audited, read-only projections.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create function public.admin_console_errors(p_from timestamptz,p_until timestamptz) returns table(id uuid,user_id uuid,post_id uuid,at timestamptz,area text,code text)
language sql stable security definer set search_path=public,pg_temp as $$
 select j.id,p.user_id,p.id,coalesce(j.finished_at,j.started_at,j.created_at),j.kind,
 public.admin_error_code(j.error)
 from public.jobs j join public.posts p on p.id=j.post_id where j.status='error' and p.deleted_at is null and coalesce(j.finished_at,j.started_at,j.created_at)>=p_from and coalesce(j.finished_at,j.started_at,j.created_at)<=p_until
 union all select c.id,p.user_id,p.id,c.started_at,c.kind,
 case when c.kind in('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','mext') then c.kind||coalesce(' '||substring(c.error from E'\\(status ([0-9]{3})\\)$'),'') end
 from public.model_calls c join public.posts p on p.id=c.post_id where c.error is not null and p.deleted_at is null and c.started_at>=p_from and c.started_at<=p_until
 union all select f.id,f.user_id,f.post_id,f.created_at,'upload','upload' from public.upload_failures f left join public.posts p on p.id=f.post_id where f.created_at>=p_from and f.created_at<=p_until and(f.post_id is null or(p.user_id=f.user_id and p.deleted_at is null))
$$;
revoke all on function public.admin_console_errors(timestamptz,timestamptz) from public,anon,authenticated,service_role;
create function public.admin_console_people(p_actor uuid,p_filter text,p_search text,p_page integer,p_zone text,p_now timestamptz,p_request_nonce uuid default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_filter not in('joined','active','errors','everyone') or p_filter is null or p_search is null or length(p_search)>120 or p_page is null or p_page<1 or p_page>100000 or p_now is null or not exists(select 1 from pg_timezone_names where name=p_zone) then raise exception 'Unavailable' using errcode='22023';end if;
 perform public.admin_record_open(p_actor,null,'people',null,p_request_nonce);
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
revoke all on function public.admin_console_people(uuid,text,text,integer,text,timestamptz,uuid)from public,anon,authenticated;
grant execute on function public.admin_console_people(uuid,text,text,integer,text,timestamptz,uuid)to service_role;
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
create function public.admin_console_error_page(p_actor uuid,p_page integer,p_now timestamptz,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_page is null or p_page<1 or p_page>100000 or p_now is null then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_record_open(p_actor,null,'errors',null,p_request_nonce);
 with errors as materialized(select min(e.id::text)::uuid id,e.user_id,case when count(distinct e.post_id)=1 then min(e.post_id::text)::uuid else null end post_id,max(e.at) at,e.area,e.code,p.handle,count(*) count from public.admin_console_errors(p_now-interval '24 hours',p_now)e join public.profiles p on p.id=e.user_id where e.at>=p_now-interval '24 hours' and e.at<=p_now group by e.user_id,p.handle,e.area,e.code),
 page as(select *from errors order by at desc,id limit 50 offset((p_page-1)::bigint*50))
 select jsonb_build_object('total',(select count(*)from errors),'errors',coalesce((select jsonb_agg(to_jsonb(page)order by at desc,id)from page),'[]'))into result;return result;
end$$;
revoke all on function public.admin_console_error_page(uuid,integer,timestamptz,uuid)from public,anon,authenticated;
grant execute on function public.admin_console_error_page(uuid,integer,timestamptz,uuid)to service_role;
create function public.admin_console_person_facts(p_actor uuid,p_target uuid,p_posts uuid[])returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_posts is null or cardinality(p_posts)>12 then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.require_admin_actor(p_actor);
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
revoke all on function public.admin_console_person_facts(uuid,uuid,uuid[])from public,anon,authenticated,service_role;

drop function public.admin_read_content(uuid,text,uuid,uuid,timestamptz,uuid,integer);
create or replace function public.admin_read_content(p_actor uuid,p_surface text,p_target uuid default null,p_post uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare payload jsonb;begin
 if p_surface not in('person','feed','meal','comments')or p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_record_open(p_actor,p_target,p_surface,p_post,p_request_nonce);
 if p_surface='comments'then
  select coalesce(jsonb_agg(to_jsonb(page)order by page.created_at desc,page.id desc),'[]')into payload from(
   select id,author,body,message,created_at,reverted_at from public.post_comments where post_id=p_post and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1
  )page;
  return jsonb_build_object('comments',payload);
 elsif p_surface='meal'then return jsonb_build_object('posts',jsonb_build_array(public.admin_post_content(p_post)));
 end if;
 select coalesce(jsonb_agg(public.admin_post_content(page.id)order by page.eaten_at desc,page.id desc),'[]')into payload from(
  select p.id,p.eaten_at from public.posts p where p.deleted_at is null
   and((p_surface='person'and p.user_id=p_target)or(p_surface='feed'and p.status='ready'and p.visibility in('everyone','followers')and exists(select 1 from public.follows f where f.follower_id=p_target and f.followee_id=p.user_id and f.status='accepted')))
   and(p_before is null or(p.eaten_at,p.id)<(p_before,p_before_id))order by p.eaten_at desc,p.id desc limit p_limit+1
 )page;
 return jsonb_build_object('person',(select jsonb_build_object('id',id,'handle',handle,'display_name',display_name,'email',case when p_surface='person'then(select email from auth.users where id=p_target)else null end)from public.profiles where id=p_target),'posts',payload,'facts',case when p_surface='person'then public.admin_console_person_facts(p_actor,p_target,array(select (entry->>'id')::uuid from jsonb_array_elements(payload)with ordinality as e(entry,n)where n<=12))else null end);
end$$;
revoke all on function public.admin_read_content(uuid,text,uuid,uuid,timestamptz,uuid,integer,uuid)from public,anon,authenticated;
grant execute on function public.admin_read_content(uuid,text,uuid,uuid,timestamptz,uuid,integer,uuid)to service_role;
-- Only actual stored grants/designations establish Since/Note; legacy unknown stays NULL.
create function public.admin_console_access(p_actor uuid,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 perform public.admin_record_open(p_actor,null,'access',null,p_request_nonce);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'handle',p.handle,'display_name',p.display_name,'role',p.role,'since',a.viewed_at,'added_by_owner',a.action='grant' and a.actor_id=(select id from public.profiles where role='owner'))order by p.role desc,p.handle,p.id),'[]')into result
 from public.profiles p left join lateral(select viewed_at,action,actor_id,role_after from public.admin_content_audit where target_id=p.id and action in('grant','remove','designate_owner')order by viewed_at desc,id desc limit 1)a on a.role_after=p.role where p.role in('admin','owner');
 return result;
end$$;
revoke all on function public.admin_console_access(uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_console_access(uuid,uuid)to service_role;
create function public.admin_console_audit(p_actor uuid,p_search text,p_page integer,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 perform public.admin_record_open(p_actor,null,'audit',null,p_request_nonce);
 if p_search is null or length(p_search)>120 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 with entries as materialized(select a.id::text,a.viewed_at,a.actor_id,a.target_id,a.surface,coalesce(actor.display_name,actor.handle,a.actor_id::text)admin,actor.handle admin_handle,target.handle person_handle
 from public.admin_content_audit a left join public.profiles actor on actor.id=a.actor_id left join public.profiles target on target.id=a.target_id where a.action='view' and a.surface in('person','feed') and (p_search='' or position(lower(p_search)in lower(coalesce(actor.handle,'')||' '||coalesce(actor.display_name,'')||' '||coalesce(target.handle,'')||' '||coalesce(target.display_name,'')))>0)),page as(select *from entries order by viewed_at desc,id::bigint desc limit 50 offset((p_page-1)::bigint*50))
 select jsonb_build_object('total',(select count(*)from entries),'entries',coalesce((select jsonb_agg(to_jsonb(page)order by viewed_at desc,id::bigint desc)from page),'[]'))into result;return result;
end$$;
revoke all on function public.admin_console_audit(uuid,text,integer,uuid)from public,anon,authenticated;
grant execute on function public.admin_console_audit(uuid,text,integer,uuid)to service_role;
-- Existing audit API is also readable by every admitted admin; mutations remain ungranted.
create or replace function public.admin_read_audit(p_actor uuid,p_before timestamptz default null,p_before_id bigint default null,p_limit integer default 50)returns setof public.admin_content_audit language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.require_admin_actor(p_actor);
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action)values(p_actor,'user',p_actor,'audit','view');
 if p_limit is null or p_limit<1 or p_limit>100 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 return query select *from public.admin_content_audit where p_before is null or(viewed_at,id)<(p_before,p_before_id)order by viewed_at desc,id desc limit p_limit+1;
end$$;
notify pgrst,'reload schema';
commit;
