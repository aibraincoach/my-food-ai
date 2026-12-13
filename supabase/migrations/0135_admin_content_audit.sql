-- #1369 backend only. Provisional number: reconcile with actual main at merge.
-- Existing installations require operator-verified myfoodai.owner_id for RT.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check(role in('user','admin','owner'));
create unique index profiles_single_owner on public.profiles(role) where role='owner';
create table public.admin_content_audit(
 id bigint generated always as identity primary key,
 actor_id uuid,
 actor_kind text not null check(actor_kind in('user','migration')),
 target_id uuid,
 surface text not null check(surface in('person','feed','meal','comments','photo','people','trace','errors','overview','reports','access','audit')),
 action text not null check(action in('view','grant','remove','designate_owner')),
 object_id uuid,
 request_nonce uuid,
 role_before text,
 role_after text,
 viewed_at timestamptz not null default clock_timestamp()
);
-- No cascading account keys: deleting either account preserves accountability.
alter table public.admin_content_audit enable row level security;
revoke all on public.admin_content_audit from public,anon,authenticated,service_role;
revoke all on sequence public.admin_content_audit_id_seq from public,anon,authenticated,service_role;
create unique index admin_content_audit_request_nonce on public.admin_content_audit(request_nonce)where request_nonce is not null;
create index admin_content_audit_time on public.admin_content_audit(viewed_at desc,id desc);
create index admin_content_audit_target on public.admin_content_audit(target_id,viewed_at desc,id desc);
create function public.protect_admin_owner()returns trigger language plpgsql set search_path=public,pg_temp as $$
declare migration_owner name;
begin
 select pg_get_userbyid(relowner)into migration_owner from pg_class where oid='public.profiles'::regclass;
 if current_user<>migration_owner and ((tg_op='INSERT'and new.role='owner')or(tg_op='UPDATE'and(new.role='owner'or old.role='owner')and new.role is distinct from old.role)or(tg_op='DELETE'and old.role='owner'))then
  raise exception 'Owner is migration managed'using errcode='42501';
 end if;
 if tg_op='DELETE'then return old;end if;return new;
end$$;
revoke all on function public.protect_admin_owner()from public,anon,authenticated,service_role;
create trigger protect_admin_owner before insert or update or delete on public.profiles for each row execute function public.protect_admin_owner();
create function public.protect_admin_audit()returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if current_user<>(select pg_get_userbyid(relowner)from pg_class where oid='public.admin_content_audit'::regclass)then raise exception 'Audit is append only'using errcode='42501';end if;
 if tg_op='DELETE'then return old;end if;return new;
end$$;
revoke all on function public.protect_admin_audit()from public,anon,authenticated,service_role;
create trigger protect_admin_audit before update or delete on public.admin_content_audit for each row execute function public.protect_admin_audit();
do $$declare owner_id uuid;begin
 if exists(select 1 from public.profiles)then
  owner_id:=nullif(current_setting('myfoodai.owner_id',true),'')::uuid;
  if owner_id is null or not exists(select 1 from public.profiles where id=owner_id and role='admin')then raise exception 'Verified existing admin owner binding required'using errcode='22023';end if;
  update public.profiles set role='owner'where id=owner_id;
  insert into public.admin_content_audit(actor_kind,target_id,surface,action,role_before,role_after)values('migration',owner_id,'access','designate_owner','admin','owner');
 end if;
end$$;
create function public.require_admin_actor(p_actor uuid,p_owner boolean default false)returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare actor_role text;begin
 select role into actor_role from public.profiles where id=p_actor for share;
 if actor_role is null or(p_owner and actor_role<>'owner')or(not p_owner and actor_role not in('admin','owner'))then raise exception 'Unavailable'using errcode='42501';end if;
end$$;
revoke all on function public.require_admin_actor(uuid,boolean)from public,anon,authenticated,service_role;
create function public.admin_record_open(p_actor uuid,p_target uuid,p_surface text,p_object uuid,p_request_nonce uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare recorded public.admin_content_audit;
begin
 -- Always live and locked, including the existing-nonce branch; nonce never grants a role.
 perform public.require_admin_actor(p_actor);
 if p_surface not in('person','feed','meal','comments','photo','people','trace','errors','overview','reports','access','audit')then
  raise exception 'Unavailable'using errcode='22023';
 end if;
 if p_surface in('meal','comments','photo','trace')or(p_surface='reports'and p_object is not null)then
  select user_id into p_target from public.posts where id=p_object and(p_surface='reports'or deleted_at is null);
 end if;
 if p_surface in('person','feed','meal','comments','photo','trace')and(p_target is null or not exists(select 1 from public.profiles where id=p_target))then
  raise exception 'Unavailable'using errcode='42501';
 end if;
 if p_request_nonce is not null then
  select *into recorded from public.admin_content_audit where request_nonce=p_request_nonce;
  if found then
   if recorded.actor_id is distinct from p_actor or recorded.target_id is distinct from p_target
    or recorded.surface is distinct from p_surface or recorded.object_id is distinct from p_object
    or recorded.actor_kind<>'user'or recorded.action<>'view'then
    raise exception 'Unavailable'using errcode='22023';
   end if;
   return;
  end if;
 end if;
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action,object_id,request_nonce)
 values(p_actor,'user',p_target,p_surface,'view',p_object,p_request_nonce)
 on conflict(request_nonce)where request_nonce is not null do nothing;
 -- Also validate any concurrent same-nonce insertion; never adopt mismatched context.
 if p_request_nonce is not null then
  select *into recorded from public.admin_content_audit where request_nonce=p_request_nonce;
  if not found or recorded.actor_id is distinct from p_actor or recorded.target_id is distinct from p_target
   or recorded.surface is distinct from p_surface or recorded.object_id is distinct from p_object
   or recorded.actor_kind<>'user'or recorded.action<>'view'then
   raise exception 'Unavailable'using errcode='22023';
  end if;
 end if;
end$$;
revoke all on function public.admin_record_open(uuid,uuid,text,uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_record_open(uuid,uuid,text,uuid,uuid)to service_role;
create function public.admin_begin_view(p_actor uuid,p_target uuid,p_surface text,p_object uuid default null)returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.admin_record_open(p_actor,p_target,p_surface,p_object,null);
end$$;
revoke all on function public.admin_begin_view(uuid,uuid,text,uuid)from public,anon,authenticated;
grant execute on function public.admin_begin_view(uuid,uuid,text,uuid)to service_role;
create function public.admin_post_content(p_id uuid)returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',p.id,'user_id',p.user_id,'caption',p.caption,'eaten_at',p.eaten_at,'created_at',p.created_at,'status',p.status,'visibility',p.visibility,'servings',p.servings,
 'items',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'portion_text',i.portion_text,'portion_grams',i.portion_grams,'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg)order by i.id),'[]')from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),
 'photos',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'position',m.position,'width',m.width,'height',m.height)order by m.position,m.id),'[]')from public.post_media m where m.post_id=p.id and m.kind='photo'))from public.posts p where p.id=p_id and p.deleted_at is null
$$;
revoke all on function public.admin_post_content(uuid)from public,anon,authenticated,service_role;
create function public.admin_read_content(p_actor uuid,p_surface text,p_target uuid default null,p_post uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 12)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare payload jsonb;begin
 if p_surface not in('person','feed','meal','comments')or p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,p_target,p_surface,p_post);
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
 return jsonb_build_object('person',(select jsonb_build_object('id',id,'handle',handle,'display_name',display_name)from public.profiles where id=p_target),'posts',payload);
end$$;
revoke all on function public.admin_read_content(uuid,text,uuid,uuid,timestamptz,uuid,integer)from public,anon,authenticated;
grant execute on function public.admin_read_content(uuid,text,uuid,uuid,timestamptz,uuid,integer)to service_role;
create function public.admin_read_photo(p_actor uuid,p_post uuid,p_media uuid)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare photo jsonb;begin
 perform public.admin_begin_view(p_actor,null,'photo',p_post);
 select jsonb_build_object('storage_path',m.storage_path)into photo from public.post_media m join public.posts p on p.id=m.post_id where p.id=p_post and p.deleted_at is null and m.id=p_media and m.kind='photo';
 if photo is null then raise exception 'Unavailable'using errcode='42501';end if;return photo;
end$$;
revoke all on function public.admin_read_photo(uuid,uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_read_photo(uuid,uuid,uuid)to service_role;
create function public.change_admin_access(p_actor uuid,p_target uuid,p_grant boolean)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare previous text;desired text;begin
 perform public.require_admin_actor(p_actor,true);
 if p_grant is null then raise exception 'Unavailable'using errcode='22023';end if;
 select role into previous from public.profiles where id=p_target for update;
 if previous is null or previous='owner'then raise exception 'Unavailable'using errcode='42501';end if;
 desired:=case when p_grant then 'admin'else 'user'end;
 update public.profiles set role=desired where id=p_target;
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action,role_before,role_after)values(p_actor,'user',p_target,'access',case when p_grant then 'grant'else 'remove'end,previous,desired);
 return jsonb_build_object('role',desired);
end$$;
revoke all on function public.change_admin_access(uuid,uuid,boolean)from public,anon,authenticated;
grant execute on function public.change_admin_access(uuid,uuid,boolean)to service_role;
create function public.admin_read_audit(p_actor uuid,p_before timestamptz default null,p_before_id bigint default null,p_limit integer default 50)returns setof public.admin_content_audit language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.require_admin_actor(p_actor,true);
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action)values(p_actor,'user',p_actor,'audit','view');
 if p_limit is null or p_limit<1 or p_limit>100 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 return query select *from public.admin_content_audit where p_before is null or(viewed_at,id)<(p_before,p_before_id)order by viewed_at desc,id desc limit p_limit+1;
end$$;
revoke all on function public.admin_read_audit(uuid,timestamptz,bigint,integer)from public,anon,authenticated;
grant execute on function public.admin_read_audit(uuid,timestamptz,bigint,integer)to service_role;
-- Client-side admin reads would bypass audit-before-data. Keep ordinary
-- own-user report SELECT; privileged projections are service-only below.
drop policy model_calls_admin_select on public.model_calls;
revoke select on public.model_calls from public,anon,authenticated;
alter policy meal_reports_read on public.meal_reports using(user_id=auth.uid());
drop policy meal_report_outbox_admin on public.meal_report_outbox;
revoke select on public.meal_report_outbox from authenticated;
revoke all on function public.meal_report_groups(uuid)from public,anon,authenticated,service_role;
create function public.admin_report_groups(p_actor uuid,p_post_id uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 with periods(days) as (values(7),(30)), entries as (
 select p.days,r.* from periods p join public.meal_reports r on r.created_at>=now()-make_interval(days=>p.days)
 where p_post_id is null or r.post_id=p_post_id
 ), food_entries as (
 -- A total/down report concerns each recorded food; an item flag concerns only
 -- that selected item. Repeated occurrences of one record count once/report.
 select distinct e.days,e.id,coalesce(item->'food_record',jsonb_build_object('state','unresolved','kind','unrecorded','key',null)) as identity
 from entries e cross join lateral jsonb_array_elements(e.snapshot->'items') item
 where e.target_item_id is null or item->>'id'=e.target_item_id::text
 ), grouped as (
 select days,'reason' as dimension,reason as key,count(*) as count,null::text as source_kind,null::text as identity_state from entries group by days,reason
 union all select days,'food',identity->>'key',count(*),identity->>'kind',identity->>'state' from food_entries group by days,identity->>'key',identity->>'kind',identity->>'state'
 union all select days,'person',user_id::text,count(*),null,null from entries group by days,user_id
 ) select coalesce(jsonb_agg(to_jsonb(grouped) order by days,dimension,count desc,key),'[]'::jsonb) into result from grouped;
 return result;
end $$;
revoke all on function public.admin_report_groups(uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_report_groups(uuid,uuid)to service_role;
create function public.admin_read_reports(p_actor uuid,p_post_id uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 25)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'post_id',r.post_id,'user_id',r.user_id,'kind',r.kind,'reason',r.reason,'note',r.note,'target_item_id',r.target_item_id,'created_at',r.created_at,'mail_state',o.state,'mail_attempts',o.attempts,'completed_at',o.completed_at)order by r.created_at desc,r.id desc),'[]')into result from(select *from public.meal_reports where(p_post_id is null or post_id=p_post_id)and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1)r join public.meal_report_outbox o on o.id=r.outbox_id;
 return result;
end$$;
revoke all on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)from public,anon,authenticated;
grant execute on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)to service_role;
notify pgrst,'reload schema';
commit;
