-- AUTHORED UNRUN: actual SQL-role/ACL/RLS/audit transactions, not GoTrue sessions.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $test$
declare own uuid:=gen_random_uuid();adm uuid:=gen_random_uuid();person uuid:=gen_random_uuid();author uuid:=gen_random_uuid();meal uuid:=gen_random_uuid();followed uuid:=gen_random_uuid();hidden uuid:=gen_random_uuid();comment_id uuid:=gen_random_uuid();outbox uuid:=gen_random_uuid();report_id uuid:=gen_random_uuid();data jsonb;before_count bigint;before_role text;surface_name text;
begin
 if exists(select 1 from public.profiles where role='owner')then raise exception 'Fresh disposable owner fixture required';end if;
 insert into auth.users(id)values(own),(adm),(person),(author);
 insert into public.profiles(id,handle,role)values(own,'owner-'||own,'owner'),(adm,'admin-'||adm,'admin'),(person,'person-'||person,'user'),(author,'author-'||author,'user');
 insert into public.posts(id,user_id,caption,status,visibility)values(meal,person,'<script>typed privately</script>','ready','only_me'),(followed,author,'Following caption','ready','followers'),(hidden,author,'Only author','ready','only_me');
 insert into public.post_comments(id,post_id,author,body)values(comment_id,meal,'user','<img onerror=typed>');
 insert into public.follows(follower_id,followee_id,status)values(person,author,'accepted');
 insert into public.meal_report_outbox(id,post_id)values(outbox,meal);
 insert into public.meal_reports(id,request_id,post_id,user_id,outbox_id,kind,reason,note,model_comment_id,fingerprint,snapshot)values(report_id,gen_random_uuid(),meal,person,outbox,'down','other','Typed report',comment_id,'fixture','{"items":[]}');
 select count(*)into before_count from public.admin_content_audit;
 execute 'set local role service_role';
 data:=public.admin_read_content(adm,'person',person);
 if data#>>'{posts,0,caption}'is distinct from '<script>typed privately</script>'then raise exception 'Private typed content missing';end if;
 if data::text like '%storage_path%'or data::text like '%photo_secret%'then raise exception 'Private address leaked';end if;
 data:=public.admin_read_content(adm,'feed',person);
 if jsonb_array_length(data->'posts')<>1 or data#>>'{posts,0,id}'is distinct from followed::text then raise exception 'Explicit Following visibility wrong';end if;
 data:=public.admin_read_content(adm,'comments',null,meal);
 if data#>>'{comments,0,body}'is distinct from '<img onerror=typed>'then raise exception 'Typed correction missing';end if;
 execute 'reset role';
 if(select count(*)from public.admin_content_audit)<>before_count+3 then raise exception 'One row per view violated';end if;
 if exists(select 1 from public.admin_content_audit where actor_id=adm and target_id is distinct from person)then raise exception 'Target audit wrong';end if;
 -- Actual authenticated admin/owner cannot use any old unaudited cross-user seam.
 execute 'set local role authenticated';
 perform set_config('request.jwt.claim.sub',adm::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',adm,'role','authenticated')::text,true);
 if exists(select 1 from public.meal_reports where id=report_id)then raise exception 'Admin direct report bypass';end if;
 begin perform 1 from public.model_calls;raise exception 'Admin direct trace bypass';exception when insufficient_privilege then null;end;
 begin perform 1 from public.meal_report_outbox;raise exception 'Admin direct outbox bypass';exception when insufficient_privilege then null;end;
 begin perform public.meal_report_groups(null);raise exception 'Old admin RPC callable';exception when insufficient_privilege then null;end;
 begin perform public.admin_read_content(own,'person',person);raise exception 'Client forged actor bypass';exception when insufficient_privilege then null;end;
 begin update public.profiles set role='owner'where id=adm;raise exception 'Client role elevation';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',own::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated')::text,true);
 if exists(select 1 from public.meal_reports where id=report_id)then raise exception 'Owner direct cross-user report bypass';end if;
 begin perform 1 from public.model_calls;raise exception 'Owner direct trace bypass';exception when insufficient_privilege then null;end;
 begin perform 1 from public.meal_report_outbox;raise exception 'Owner direct outbox bypass';exception when insufficient_privilege then null;end;
 begin perform public.meal_report_groups(null);raise exception 'Owner old RPC callable';exception when insufficient_privilege then null;end;
 -- Ordinary report owner still reads their own data under existing ownership.
 perform set_config('request.jwt.claim.sub',person::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
 if not exists(select 1 from public.meal_reports where id=report_id)then raise exception 'Own report access lost';end if;
 execute 'set local role service_role';
 data:=public.admin_read_reports(adm,meal);if data#>>'{0,note}'is distinct from 'Typed report'then raise exception 'Audited report unavailable';end if;
 data:=public.admin_report_groups(own,meal);if jsonb_array_length(data)=0 then raise exception 'Audited owner groups unavailable';end if;
 -- Reports retain their original owner after soft deletion; other surfaces
 -- still refuse the same hidden object. Each projection audits exactly once.
 execute 'reset role';
 update public.posts set deleted_at=now()where id=meal;
 select count(*)into before_count from public.admin_content_audit;
 execute 'set local role service_role';
 data:=public.admin_read_reports(adm,meal);
 if data#>>'{0,note}'is distinct from 'Typed report'then raise exception 'Deleted meal report unavailable';end if;
 data:=public.admin_report_groups(own,meal);
 if jsonb_array_length(data)=0 then raise exception 'Deleted meal report groups unavailable';end if;
 foreach surface_name in array array['meal','comments','photo','trace']loop
  begin perform public.admin_begin_view(adm,null,surface_name,meal);raise exception 'Deleted private object allowed';exception when insufficient_privilege then null;end;
 end loop;
 execute 'reset role';
 if(select count(*)from public.admin_content_audit)<>before_count+2 then raise exception 'Deleted report projection audit count wrong';end if;
 if(select count(*)from public.admin_content_audit where object_id=meal and surface='reports' and action='view' and target_id=person and actor_id in(adm,own))<>4 then raise exception 'Deleted report audit owner/object/actor wrong';end if;
 if exists(select 1 from public.admin_content_audit where object_id=meal and surface='reports' and target_id is distinct from person)then raise exception 'Deleted report lost audit owner';end if;
 update public.posts set deleted_at=null where id=meal;
 execute 'set local role service_role';
 begin perform public.change_admin_access(adm,person,true);raise exception 'Admin can grant';exception when insufficient_privilege then null;end;
 perform public.change_admin_access(own,person,true);perform public.admin_read_content(person,'meal',null,meal);
 perform public.change_admin_access(own,person,false);
 begin perform public.admin_read_content(person,'meal',null,meal);raise exception 'Removed admin can read next request';exception when insufficient_privilege then null;end;
 begin perform public.change_admin_access(own,own,false);raise exception 'Owner demotion';exception when insufficient_privilege then null;end;
 begin delete from public.profiles where id=own;raise exception 'Owner deletion';exception when insufficient_privilege then null;end;
 begin delete from public.admin_content_audit;raise exception 'Audit delete allowed';exception when insufficient_privilege then null;end;
 begin update public.admin_content_audit set surface='person';raise exception 'Audit update allowed';exception when insufficient_privilege then null;end;
 begin perform 1 from public.admin_content_audit;raise exception 'Direct audit read allowed';exception when insufficient_privilege then null;end;
 perform public.admin_read_audit(adm);
 perform public.admin_read_audit(own);
 execute 'reset role';
 -- Force audit insertion failure: data and role change both fail atomically.
 execute 'create function pg_temp.reject_audit()returns trigger language plpgsql as $body$begin raise exception ''AUDIT_TEST_REFUSAL''using errcode=''P0001'';end$body$';
 execute 'create trigger test_reject_audit before insert on public.admin_content_audit for each row execute function pg_temp.reject_audit()';
 select role into before_role from public.profiles where id=person;
 execute 'set local role service_role';
 begin perform public.admin_read_content(adm,'person',person);raise exception 'Audit failed open';exception when raise_exception then if sqlerrm<>'AUDIT_TEST_REFUSAL'then raise;end if;end;
 begin perform public.change_admin_access(own,person,true);raise exception 'Access failed open';exception when raise_exception then if sqlerrm<>'AUDIT_TEST_REFUSAL'then raise;end if;end;
 execute 'reset role';
 if(select role from public.profiles where id=person)is distinct from before_role then raise exception 'Unaudited grant committed';end if;
 execute 'drop trigger test_reject_audit on public.admin_content_audit';
 select count(*)into before_count from public.admin_content_audit where target_id=person;
 delete from auth.users where id=person;
 if(select count(*)from public.admin_content_audit where target_id=person)<>before_count then raise exception 'Account deletion erased audit';end if;
end$test$;
rollback;
