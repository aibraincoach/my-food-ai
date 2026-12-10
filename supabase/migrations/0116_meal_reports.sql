-- Owner meal reports. Schema/readback before dependent application deployment.
-- Mail delivery remains disabled until the existing Auth sender is verified.
begin;
create table public.meal_report_outbox (
 id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts on delete cascade,
 state text not null default 'pending' check(state in ('pending','not_configured','transmitting','accepted','definitely_not_accepted','delivery_unknown')),
 created_at timestamptz not null default now(), run_after timestamptz not null default now(),
 attempts integer not null default 0, token uuid, lease_until timestamptz,
 reserved_at timestamptz, previous_gate timestamptz, mail_snapshot jsonb,
 completed_at timestamptz
);
create table public.meal_reports (
 id uuid primary key default gen_random_uuid(), request_id uuid not null,
 post_id uuid not null references public.posts on delete cascade,
 user_id uuid not null references auth.users on delete cascade,
 outbox_id uuid not null references public.meal_report_outbox on delete cascade,
 kind text not null check(kind in ('numbers','down')), target_item_id uuid,
 reason text not null, note text not null check(char_length(note)<=280),
 model_comment_id uuid not null, fingerprint text not null,
 snapshot jsonb not null, created_at timestamptz not null default now(),
 unique(user_id,request_id),
 check((kind='numbers' and reason in ('high','low','wrong_food','other')) or
       (kind='down' and target_item_id is null and reason in ('too_slow','wrong_food','wrong_numbers','confusing','other','none')))
);
create index meal_reports_recent on public.meal_reports(created_at desc);
create index meal_reports_post on public.meal_reports(post_id,created_at desc);
create table public.meal_report_mail_gate (
 post_id uuid primary key references public.posts on delete cascade,
 not_before timestamptz not null default '-infinity', reservation uuid
);
alter table public.meal_reports enable row level security;
alter table public.meal_report_outbox enable row level security;
alter table public.meal_report_mail_gate enable row level security;
create policy meal_reports_read on public.meal_reports for select to authenticated using
 (user_id=auth.uid() or exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy meal_report_outbox_admin on public.meal_report_outbox for select to authenticated using
 (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
revoke all on public.meal_reports,public.meal_report_outbox,public.meal_report_mail_gate from public,anon,authenticated;
grant select on public.meal_reports,public.meal_report_outbox to authenticated;
grant select,insert,delete on public.meal_reports to service_role;
grant all on public.meal_report_outbox,public.meal_report_mail_gate to service_role;

-- A source reference is a record identity only for the producer contracts below.
-- No food-name matching and no live lookup of mutable provider/cache records.
create function public.meal_report_food_identity(p_ref text,p_owner uuid) returns jsonb
language sql immutable security invoker set search_path=public,pg_temp as $$
 select case
 when p_ref ~ '^[1-9][0-9]*$' then jsonb_build_object('state','resolved','kind','usda','key',p_ref)
 when p_ref ~ '^mext:[0-9]{5}$' then jsonb_build_object('state','resolved','kind','mext','key',substring(p_ref from 6))
 when p_ref ~ '^off:[0-9]{8,14}$' then jsonb_build_object('state','resolved','kind','off','key',substring(p_ref from 5))
 -- barcode_corrections is unique(gtin,user_id), not globally unique by GTIN.
 when p_ref ~ '^barcode-own:[0-9]{8,14}$' and p_owner is not null then
 jsonb_build_object('state','resolved','kind','barcode_own','key',p_owner::text||':'||substring(p_ref from 13))
 else jsonb_build_object('state','unresolved','key',null,'kind',case
 when p_ref is null then 'unrecorded'
 when p_ref ~ '^barcode-own:' then 'barcode_own'
 when p_ref ~ '^off:' then 'off'
 when p_ref ~ '^mext:' then 'mext'
 when p_ref ~ '^[0-9]+$' then 'usda'
 when p_ref ~ '^estimate:' then 'estimate'
 when p_ref='label' or p_ref ~ '^label:' then 'label'
 when p_ref ~ '^user:' then 'entered'
 when p_ref ~ '^recipe:' then 'recipe'
 when p_ref ~ '^unavailable:' then 'unavailable'
 else 'unrecorded' end) end
$$;
revoke all on function public.meal_report_food_identity(text,uuid) from public,anon,authenticated;
grant execute on function public.meal_report_food_identity(text,uuid) to service_role;

create function public.record_meal_report(p_post_id uuid,p_request_id uuid,p_model_comment_id uuid,p_fingerprint text,
 p_kind text,p_target_item_id uuid,p_reason text,p_note text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb; shown jsonb; out_id uuid; report_id uuid; previous public.meal_reports;
begin
 -- The existing item/nutrition triggers take this same meal lock before editing.
 perform 1 from public.posts where id=p_post_id and user_id=auth.uid() and deleted_at is null and status='ready' for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501';end if;
 if p_request_id is null or p_model_comment_id is null or p_fingerprint is null or p_kind is null or p_reason is null or p_note is null or char_length(p_note)>280
 or not ((p_kind='numbers' and p_reason in ('high','low','wrong_food','other')) or
 (p_kind='down' and p_target_item_id is null and p_reason in ('too_slow','wrong_food','wrong_numbers','confusing','other','none'))) then
 raise exception 'Invalid report' using errcode='22023';end if;
 select * into previous from public.meal_reports where user_id=auth.uid() and request_id=p_request_id;
 if found then
  if previous.post_id is distinct from p_post_id or previous.model_comment_id is distinct from p_model_comment_id or previous.fingerprint is distinct from p_fingerprint
   or previous.kind is distinct from p_kind or previous.target_item_id is distinct from p_target_item_id or previous.reason is distinct from p_reason or previous.note is distinct from p_note then
   raise exception 'Request reused' using errcode='22023';end if;
  return previous.id;
 end if;
 r:=public.feedback_revision(p_post_id);
 if r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then
 raise exception 'Meal changed' using errcode='PT409';end if;
 if p_target_item_id is not null and not exists(select 1 from public.current_post_items where post_id=p_post_id and id=p_target_item_id) then
 raise exception 'Invalid target' using errcode='22023';end if;
 -- Whitelist actual storage, never take numbers, identities or timestamps from the caller.
 select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'portion',i.portion_text,
 'portion_grams',i.portion_grams,'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
 'food_record',public.meal_report_food_identity(n.source_ref,auth.uid()),
 'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g) order by i.id),'[]'::jsonb),
 'total',jsonb_build_object('calories',sum(n.calories),'protein_g',sum(n.protein_g),'carbs_g',sum(n.carbs_g),'fat_g',sum(n.fat_g)),
 'missing',jsonb_build_object('calories',count(*) filter(where n.calories is null),'protein_g',count(*) filter(where n.protein_g is null),'carbs_g',count(*) filter(where n.carbs_g is null),'fat_g',count(*) filter(where n.fat_g is null)),
 'nutrition_basis','consumed_portion','analysis_duration_ms',null,'free_queue',null) into shown
 from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p_post_id;
 select id into out_id from public.meal_report_outbox where post_id=p_post_id and state in ('pending','not_configured','definitely_not_accepted') and attempts<3 order by created_at,id limit 1 for update;
 if out_id is null then
  insert into public.meal_report_outbox(post_id) values(p_post_id) returning id into out_id;
  insert into public.jobs(post_id,kind,payload) values(null,'report_mail',jsonb_build_object('outboxId',out_id));
 end if;
 insert into public.meal_reports(request_id,post_id,user_id,outbox_id,kind,target_item_id,reason,note,model_comment_id,fingerprint,snapshot)
 values(p_request_id,p_post_id,auth.uid(),out_id,p_kind,p_target_item_id,p_reason,p_note,p_model_comment_id,p_fingerprint,shown) returning id into report_id;
 if p_kind='down' then
  insert into public.post_feedback(post_id,user_id,verdict,model_comment_id,item_fingerprint) values(p_post_id,auth.uid(),'down',p_model_comment_id,p_fingerprint)
  on conflict(post_id,user_id) do update set verdict=excluded.verdict,model_comment_id=excluded.model_comment_id,item_fingerprint=excluded.item_fingerprint;
 end if;
 return report_id;
end $$;
revoke all on function public.record_meal_report(uuid,uuid,uuid,text,text,uuid,text,text) from public,anon;
grant execute on function public.record_meal_report(uuid,uuid,uuid,text,text,uuid,text,text) to authenticated;

-- Preserve older clients: their down vote also enters the same transaction/outbox.
create or replace function public.save_revision_feedback(p_post_id uuid,p_model_comment_id uuid,p_fingerprint text,p_verdict text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb;
begin
 -- Every legacy vote is a fresh request for the CURRENT revision, even when its
 -- deterministic down-report identity already exists. Lock/check BEFORE reuse.
 perform 1 from public.posts where id=p_post_id and user_id=auth.uid() and deleted_at is null and status='ready' for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501';end if;
 if p_model_comment_id is null or p_fingerprint is null then raise exception 'Invalid revision' using errcode='22023';end if;
 if p_verdict not in ('up','down') or p_verdict is null then raise exception 'Invalid verdict' using errcode='22023';end if;
 r:=public.feedback_revision(p_post_id);
 if r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then raise exception 'Meal changed' using errcode='PT409';end if;
 if p_verdict='down' then
  perform public.record_meal_report(p_post_id,md5(concat_ws(':',auth.uid(),p_post_id,p_model_comment_id,p_fingerprint,'legacy-down'))::uuid,p_model_comment_id,p_fingerprint,'down',null,'none','');
 end if;
 -- A reused report intentionally creates no report/outbox/job. It must not skip
 -- this requested vote: down -> up -> down restores down on the same revision.
 insert into public.post_feedback(post_id,user_id,verdict,model_comment_id,item_fingerprint) values(p_post_id,auth.uid(),p_verdict,p_model_comment_id,p_fingerprint)
 on conflict(post_id,user_id) do update set verdict=excluded.verdict,model_comment_id=excluded.model_comment_id,item_fingerprint=excluded.item_fingerprint
 where public.post_feedback.verdict is distinct from excluded.verdict
    or public.post_feedback.model_comment_id is distinct from excluded.model_comment_id
    or public.post_feedback.item_fingerprint is distinct from excluded.item_fingerprint;
end $$;

create function public.begin_meal_report_mail(p_outbox_id uuid,p_job_id uuid,p_configured boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.meal_report_outbox; g public.meal_report_mail_gate; post uuid; claim uuid; stamp timestamptz:=clock_timestamp();
begin
 select post_id into post from public.meal_report_outbox where id=p_outbox_id;
 if post is null then return null;end if;
 perform 1 from public.posts where id=post for update;
 if not exists(select 1 from public.jobs where id=p_job_id and kind='report_mail' and post_id is null and status='running' and payload->>'outboxId'=p_outbox_id::text) then raise exception 'Invalid claim';end if;
 select * into o from public.meal_report_outbox where id=p_outbox_id for update;
 if o.state='transmitting' then
  if o.lease_until<=stamp then
   update public.meal_report_outbox set state='delivery_unknown',completed_at=stamp where id=o.id;
   update public.meal_report_mail_gate set not_before=greatest(not_before,stamp+interval '10 minutes') where post_id=post;
  end if;
  return null;
 end if;
 if o.state not in ('pending','not_configured','definitely_not_accepted') or o.attempts>=3 then return null;end if;
 if p_configured is distinct from true then update public.meal_report_outbox set state='not_configured' where id=o.id;return null;end if;
 insert into public.meal_report_mail_gate(post_id) values(post) on conflict do nothing;
 select * into g from public.meal_report_mail_gate where post_id=post for update;
 if greatest(g.not_before,o.run_after)>stamp then
  insert into public.jobs(post_id,kind,payload,run_after) values(null,'report_mail',jsonb_build_object('outboxId',o.id),greatest(g.not_before,o.run_after));return null;
 end if;
 claim:=gen_random_uuid();
 update public.meal_report_mail_gate set not_before=stamp+interval '10 minutes',reservation=claim where post_id=post;
 update public.meal_report_outbox set state='transmitting',attempts=attempts+1,token=claim,reserved_at=stamp,previous_gate=g.not_before,lease_until=stamp+interval '30 seconds',
 mail_snapshot=coalesce(mail_snapshot,(select jsonb_agg(jsonb_build_object('kind',kind,'reason',reason,'note',note,'target_item_id',target_item_id,'snapshot',snapshot) order by created_at,id) from public.meal_reports where outbox_id=o.id))
 where id=o.id returning * into o;
 -- A durable watchdog classifies a lost acknowledgement. It NEVER resends this attempt.
 insert into public.jobs(post_id,kind,payload,run_after) values(null,'report_mail',jsonb_build_object('outboxId',o.id),o.lease_until);
 return jsonb_build_object('id',o.id,'postId',post,'token',claim,'reports',o.mail_snapshot);
end $$;
create function public.finish_meal_report_mail(p_outbox_id uuid,p_token uuid,p_outcome text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.meal_report_outbox; post uuid; stamp timestamptz:=clock_timestamp();
begin
 if p_outcome not in ('accepted','definitely_not_accepted','delivery_unknown') or p_outcome is null then raise exception 'Invalid outcome';end if;
 select post_id into post from public.meal_report_outbox where id=p_outbox_id;
 perform 1 from public.posts where id=post for update;
 select * into o from public.meal_report_outbox where id=p_outbox_id for update;
 if o.state is distinct from 'transmitting' or o.token is distinct from p_token then return false;end if;
 if o.lease_until<=stamp then p_outcome:='delivery_unknown';end if;
 update public.meal_report_outbox set state=p_outcome,completed_at=stamp,run_after=stamp+make_interval(secs=>30*power(2,o.attempts-1)::integer) where id=o.id;
 if p_outcome in ('accepted','delivery_unknown') then
  update public.meal_report_mail_gate set not_before=greatest(not_before,stamp+interval '10 minutes') where post_id=post;
 end if;
 if p_outcome='definitely_not_accepted' then
  update public.meal_report_mail_gate set not_before=o.previous_gate,reservation=null where post_id=post and reservation=p_token;
  if o.attempts<3 then insert into public.jobs(post_id,kind,payload,run_after) values(null,'report_mail',jsonb_build_object('outboxId',o.id),stamp+make_interval(secs=>30*power(2,o.attempts-1)::integer));end if;
 end if;
 return true;
end $$;
revoke all on function public.begin_meal_report_mail(uuid,uuid,boolean),public.finish_meal_report_mail(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.begin_meal_report_mail(uuid,uuid,boolean),public.finish_meal_report_mail(uuid,uuid,text) to service_role;
-- Aggregations execute under the caller's RLS; role check is independent of any
-- service client, and person identifiers stay inside this admin-only endpoint.
create function public.meal_report_groups(p_post_id uuid default null) returns jsonb
language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then raise exception 'Unavailable' using errcode='42501';end if;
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
revoke all on function public.meal_report_groups(uuid) from public,anon;
grant execute on function public.meal_report_groups(uuid) to authenticated;

-- Schema-first cutover: older workers fail before claiming any new job kind.
-- Existing claimed jobs may finish; queued work waits for the compatible worker.
create or replace function public.claim_owned_job(p_reader_format integer,p_now timestamptz default now()) returns public.jobs
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_reader_format is distinct from 3 then raise exception 'Report-aware worker required' using errcode='22023';end if;
 return public.claim_post_job(p_now,true);
end $$;
revoke all on function public.claim_owned_job(timestamptz),public.claim_job(timestamptz) from service_role;
notify pgrst,'reload schema';
commit;
