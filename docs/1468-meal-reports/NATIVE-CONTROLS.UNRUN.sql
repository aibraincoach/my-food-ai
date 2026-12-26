-- Native transaction control, executed by tests/db/meal-reports.test.mjs. Disposable UTF8 local database
-- through current migrations, including audited admin projections in0129. No production binding or apply authority.
-- One transaction, no email/worker process. This is not the separate two-session
-- lock-concurrency proof; that remains an acceptance prerequisite.
begin;
set local client_encoding='UTF8';
set local statement_timeout='5s';set local lock_timeout='1s';
do $test$
declare u uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); model uuid:=gen_random_uuid(); revision jsonb; request uuid:=gen_random_uuid(); r uuid; o uuid; j uuid; claim jsonb; second uuid; token uuid; before_count integer; audit_before bigint; reports jsonb; groups jsonb;
begin
 if current_setting('server_encoding')<>'UTF8' then raise exception 'UTF8 disposable database required';end if;
 insert into auth.users(id)values(u),(stranger),(manager);
 insert into public.profiles(id,handle,role)values(u,'report-'||u,'user'),(stranger,'report-'||stranger,'user'),(manager,'report-'||manager,'admin');
 insert into public.posts(id,user_id,status)values(p,u,'ready');
 insert into public.post_items(id,post_id,name,portion_text)values(item,p,'Synthetic rice','one serving');
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g)values(item,null,0,20,1);
 insert into public.post_comments(id,post_id,author,body)values(model,p,'model','{}');
 perform set_config('request.jwt.claim.sub',u::text,true);
 revision:=public.feedback_revision(p);
 r:=public.record_meal_report(p,request,model,revision->>'fingerprint','numbers',item,'high',repeat('🍷',280));
 if public.record_meal_report(p,request,model,revision->>'fingerprint','numbers',item,'high',repeat('🍷',280))<>r then raise exception 'Idempotent retry changed identity';end if;
 select outbox_id into o from public.meal_reports where id=r;
 if (select snapshot#>'{items,0,calories}' from public.meal_reports where id=r)<>'null'::jsonb or (select snapshot#>'{items,0,protein_g}' from public.meal_reports where id=r)<>'0'::jsonb then raise exception 'Unknown became zero';end if;
 begin perform public.record_meal_report(p,gen_random_uuid(),model,repeat('f',32),'numbers',item,'high','');raise exception 'Stale accepted';exception when sqlstate 'PT409' then null;end;
 begin perform public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','numbers',gen_random_uuid(),'low','');raise exception 'Foreign item accepted';exception when sqlstate '22023' then null;end;
 begin perform public.record_meal_report(p,request,model,revision->>'fingerprint','numbers',item,'low','');raise exception 'Request identity changed';exception when sqlstate '22023' then null;end;
 perform set_config('request.jwt.claim.sub',stranger::text,true);
 begin perform public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','down',null,'too_slow','');raise exception 'Other owner accepted';exception when sqlstate '42501' then null;end;
 execute 'set local role authenticated';
 if exists(select 1 from public.meal_reports where post_id=p) then raise exception 'Stranger read report';end if;
 begin perform 1 from public.meal_report_outbox where id=o;raise exception 'Stranger read outbox';exception when sqlstate '42501' then null;end;
 execute 'reset role';perform set_config('request.jwt.claim.sub',u::text,true);
 execute 'set local role authenticated';
 if (select count(*) from public.meal_reports where post_id=p)<>1 then raise exception 'Flagger cannot read own report';end if;
 if has_table_privilege('authenticated','public.meal_reports','update') or has_table_privilege('authenticated','public.meal_reports','insert') then raise exception 'Direct snapshot mutation granted';end if;
 execute 'reset role';
 -- Down and flag coalesce into the SAME logical notification, snapshots append.
 perform public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','down',null,'too_slow','');
 if (select count(*) from public.meal_reports where outbox_id=o)<>2 or (select count(*) from public.meal_report_outbox where post_id=p)<>1 then raise exception 'Coalescing lost reports';end if;
 select id into j from public.jobs where kind='report_mail' and payload->>'outboxId'=o::text limit 1;
 update public.jobs set status='running' where id=j;
 claim:=public.begin_meal_report_mail(o,j,false);
 if claim is not null or (select state from public.meal_report_outbox where id=o)<>'not_configured' then raise exception 'Disabled configuration not visible';end if;
 claim:=public.begin_meal_report_mail(o,j,true);token:=(claim->>'token')::uuid;
 if claim is null then raise exception 'Claim missing';end if;
 if public.finish_meal_report_mail(o,gen_random_uuid(),'accepted') then raise exception 'Foreign token completed';end if;
 if not public.finish_meal_report_mail(o,token,'definitely_not_accepted') then raise exception 'Definite failure lost';end if;
 if (select count(*) from public.meal_reports where outbox_id=o)<>2 then raise exception 'Email failure removed reports';end if;
 update public.meal_report_outbox set run_after=now()-interval '1s' where id=o;
 claim:=public.begin_meal_report_mail(o,j,true);
 if (claim->>'id')::uuid<>o or claim->>'token'=token::text then raise exception 'Retry not fenced same logical outbox';end if;
 token:=(claim->>'token')::uuid;
 if not public.finish_meal_report_mail(o,token,'accepted') then raise exception 'Acceptance failed';end if;
 if public.finish_meal_report_mail(o,token,'accepted') then raise exception 'Acceptance duplicated';end if;
 -- New report has its own outbox, but shares accepted/uncertain rolling gate.
 second:=public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','numbers',null,'low','');
 select outbox_id into second from public.meal_reports where id=second;
 insert into public.jobs(post_id,kind,status,payload)values(null,'report_mail','running',jsonb_build_object('outboxId',second))returning id into j;
 if public.begin_meal_report_mail(second,j,true) is not null then raise exception 'Meal throttle bypassed';end if;
 -- Synthetic clock state, not a ten-minute wait or a real transmission.
 update public.meal_report_mail_gate set not_before=now()-interval '1s' where post_id=p;
 claim:=public.begin_meal_report_mail(second,j,true);token:=(claim->>'token')::uuid;
 update public.meal_report_outbox set lease_until=now()-interval '1s' where id=second;
 claim:=public.begin_meal_report_mail(second,j,true);
 if claim is not null or (select state from public.meal_report_outbox where id=second)<>'delivery_unknown' then raise exception 'Lost handoff not unknown';end if;
 if public.finish_meal_report_mail(second,token,'definitely_not_accepted') or public.begin_meal_report_mail(second,j,true) is not null then raise exception 'Unknown automatically retried';end if;
 perform set_config('request.jwt.claim.sub',manager::text,true);execute 'set local role authenticated';
 if exists(select 1 from public.meal_reports where post_id=p) then raise exception 'Admin raw cross-user report bypass';end if;
 begin perform 1 from public.meal_report_outbox where id=o;raise exception 'Admin raw outbox bypass';exception when sqlstate '42501' then null;end;
 begin perform public.meal_report_groups(p);raise exception 'Admin legacy grouping bypass';exception when sqlstate '42501' then null;end;
 execute 'reset role';
 select count(*) into audit_before from public.admin_content_audit;
 execute 'set local role service_role';reports:=public.admin_read_reports(manager,p);execute 'reset role';
 if jsonb_array_length(reports)<>3 then raise exception 'Admin cannot read reports';end if;
 if (select array_agg((entry->>'id')::uuid order by (entry->>'id')::uuid) from jsonb_array_elements(reports)entry)
 is distinct from (select array_agg(id order by id) from public.meal_reports where post_id=p) then raise exception 'Audited report identities differ';end if;
 if (select count(*) from public.admin_content_audit)<>audit_before+1
 or (select count(*) from public.admin_content_audit where actor_id=manager and target_id=u and surface='reports'and action='view'and object_id=p)<>1 then raise exception 'Report projection audit mismatch';end if;
 select count(*) into audit_before from public.admin_content_audit;
 execute 'set local role service_role';groups:=public.admin_report_groups(manager,p);execute 'reset role';
 if (select count(*) from public.admin_content_audit)<>audit_before+1
 or (select count(*) from public.admin_content_audit where actor_id=manager and target_id=u and surface='reports'and action='view'and object_id=p)<>2 then raise exception 'Grouping projection audit mismatch';end if;
 if not exists(select 1 from jsonb_array_elements(groups) g where g->>'days'='7' and g->>'dimension'='reason' and g->>'key'='high' and g->>'count'='1')
 or not exists(select 1 from jsonb_array_elements(groups) g where g->>'days'='30' and g->>'dimension'='person' and g->>'key'=u::text and g->>'count'='3')
 or not exists(select 1 from jsonb_array_elements(groups) g where g->>'days'='7' and g->>'dimension'='food' and g->>'identity_state'='unresolved' and g->>'source_kind'='unrecorded' and g->>'key' is null and g->>'count'='3') then raise exception 'Admin grouping/count mismatch';end if;
 execute 'set local role authenticated';
 begin perform public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','down',null,'too_slow','');raise exception 'Admin spoofed reporter';exception when sqlstate '42501' then null;end;
 execute 'reset role';
 if exists(select 1 from public.jobs where kind='report_mail' and payload->>'outboxId' in (o::text,second::text) and post_id is not null) then raise exception 'Mail job can mutate meal analysis';end if;
 select count(*) into before_count from public.meal_reports where post_id=p;
 update public.item_nutrition set protein_g=42 where post_item_id=item;
 if (select snapshot#>'{items,0,protein_g}' from public.meal_reports where id=r)<>'0'::jsonb or (select count(*) from public.meal_reports where post_id=p)<>before_count then raise exception 'Snapshot changed with nutrition';end if;
end $test$;
rollback;
