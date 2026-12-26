-- AUTHORED / UNRUN / UNPARSED. Disposable UTF8 current0200 + reviewed meal_reports.sql only.
-- #1597: thumbs-down stores a vote only; reports come from record_meal_report.
begin;
set local client_encoding='UTF8';
set local statement_timeout='5s';set local lock_timeout='1s';
do $test$
declare u uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); model uuid:=gen_random_uuid(); rev jsonb; newer jsonb; request uuid; report uuid; outbox uuid; saved_snapshot jsonb; jobs_before integer;
begin
 if current_setting('server_encoding')<>'UTF8' then raise exception 'UTF8 disposable database required';end if;
 insert into auth.users(id)values(u),(stranger);
 insert into public.profiles(id,handle,role)values(u,'legacy-'||u,'user'),(stranger,'legacy-'||stranger,'user');
 insert into public.posts(id,user_id,status)values(p,u,'ready');
 insert into public.post_items(id,post_id,name,portion_text)values(item,p,'Synthetic legacy vote rice','one serving');
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g)values(item,100,3,20,1);
 insert into public.post_comments(id,post_id,author,body)values(model,p,'model','{}');
 insert into public.jobs (post_id, kind, status, finished_at) values (p, 'analyze', 'finished', now() - interval '8 seconds');
 perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
 rev:=public.feedback_revision(p);
 request:=md5(concat_ws(':',u,p,model,rev->>'fingerprint','legacy-down'))::uuid;
 perform public.save_revision_feedback(p,model,rev->>'fingerprint','down');
 if (select count(*) from public.meal_reports where post_id=p)<>0 then raise exception 'Legacy down must not auto-file a report';end if;
 if (select verdict from public.post_feedback where post_id=p and user_id=u) is distinct from 'down' then raise exception 'First legacy down not saved';end if;
 report := public.record_meal_report(p, request, model, rev->>'fingerprint', 'down', null, 'too_slow', 'legacy note', array['too_slow']::text[]);
 select outbox_id,snapshot into strict outbox,saved_snapshot from public.meal_reports where id=report;
 select count(*) into jobs_before from public.jobs where kind='report_mail' and payload->>'outboxId'=outbox::text;
 if jobs_before<>1 then raise exception 'First send must enqueue exactly one logical notification';end if;
 perform public.save_revision_feedback(p,model,rev->>'fingerprint','up');
 if (select verdict from public.post_feedback where post_id=p and user_id=u) is distinct from 'up' then raise exception 'Legacy up not saved';end if;
 perform public.save_revision_feedback(p,model,rev->>'fingerprint','down');
 if not exists(select 1 from public.post_feedback where post_id=p and user_id=u and verdict='down' and model_comment_id=model and item_fingerprint=rev->>'fingerprint') then raise exception 'Down up down did not restore requested current down';end if;
 if (select count(*) from public.meal_reports where post_id=p)<>1 or
    (select count(*) from public.meal_report_outbox where post_id=p)<>1 or
    (select count(*) from public.jobs where kind='report_mail' and payload->>'outboxId'=outbox::text)<>jobs_before or
    not exists(select 1 from public.meal_reports where id=report and request_id=request and outbox_id=outbox and snapshot=saved_snapshot) then raise exception 'Repeated down duplicated or rewrote report/mail';end if;
 update public.item_nutrition set calories=101 where post_item_id=item;
 newer:=public.feedback_revision(p);
 if newer->>'fingerprint' is not distinct from rev->>'fingerprint' then raise exception 'Fixture failed to create a different revision';end if;
 perform public.save_revision_feedback(p,model,newer->>'fingerprint','up');
 begin perform public.save_revision_feedback(p,model,rev->>'fingerprint','down');raise exception 'Stale legacy request reused report';exception when sqlstate 'PT409' then null;end;
 if not exists(select 1 from public.post_feedback where post_id=p and user_id=u and verdict='up' and item_fingerprint=newer->>'fingerprint') then raise exception 'Stale legacy reuse changed current vote';end if;
 perform set_config('request.jwt.claims', jsonb_build_object('sub', stranger, 'role', 'authenticated')::text, true);
 begin perform public.save_revision_feedback(p,model,rev->>'fingerprint','down');raise exception 'Other owner accepted';exception when sqlstate '42501' then null;end;
 perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
 update public.posts set deleted_at=now() where id=p;
 begin perform public.save_revision_feedback(p,model,rev->>'fingerprint','down');raise exception 'Deleted legacy meal accepted';exception when sqlstate '42501' then null;end;
 if (select count(*) from public.meal_reports where post_id=p)<>1 or (select count(*) from public.meal_report_outbox where post_id=p)<>1 or
    (select count(*) from public.jobs where kind='report_mail' and payload->>'outboxId'=outbox::text)<>jobs_before then raise exception 'Refused legacy request changed mail/report counts';end if;
end $test$;
rollback;