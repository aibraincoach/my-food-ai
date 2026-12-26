-- #1597: wait-time stats, feedback reports without legacy empty down rows, owner totals.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

alter table public.meal_reports
  add column if not exists reasons text[];

alter table public.meal_reports
  drop constraint if exists meal_reports_reasons_check;

alter table public.meal_reports add constraint meal_reports_reasons_check check (
  reasons is null
  or (
    cardinality(reasons) >= 1
    and reasons <@ array['too_slow','wrong_food','wrong_numbers','confusing','other']::text[]
  )
);

-- Empty thumbs-down rows filed before #1597 (no real answer).
delete from public.meal_reports
where kind = 'down' and reason = 'none' and coalesce(note, '') = '';

drop function if exists public.record_meal_report(uuid, uuid, uuid, text, text, uuid, text, text);
drop function if exists public.meal_wait_stats(text);

-- How long meals of the last 7 days took, photo and typed. A meal's time ends at its first finished analysis: a later one,
-- after a correction or an added photo, is not waiting. It starts from the ended jobs, which have an index by time.
-- One query for both kinds; the server keeps the answer for 10 minutes.
create or replace function public.meal_wait_stats()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with first_finish as (
    select j.post_id, min(j.finished_at) as finished_at
    from public.jobs j
    where j.kind = 'analyze' and j.status = 'finished' and j.finished_at >= now() - interval '7 days'
    group by j.post_id
  ), samples as (
    select case when exists (select 1 from public.post_media m where m.post_id = p.id and m.kind = 'photo') then 'photo' else 'typed' end as kind,
      extract(epoch from (f.finished_at - p.created_at)) * 1000 as ms
    from first_finish f
    join public.posts p on p.id = f.post_id
    where p.deleted_at is null and p.status = 'ready' and p.created_at >= now() - interval '7 days'
      and not exists (select 1 from public.official_example_accounts o where o.user_id = p.user_id and o.enabled)
  )
  select jsonb_object_agg(k.kind, jsonb_build_object('kind', k.kind, 'count', s.count, 'medianMs', s.median, 'p90Ms', s.p90))
  from (values ('photo'), ('typed')) k(kind)
  cross join lateral (
    select count(*)::int as count, coalesce(percentile_cont(0.5) within group (order by ms), 0) as median,
      coalesce(percentile_cont(0.9) within group (order by ms), 0) as p90
    from samples where samples.kind = k.kind
  ) s;
$$;

revoke all on function public.meal_wait_stats() from public, anon, authenticated;
grant execute on function public.meal_wait_stats() to service_role;

create or replace function public.dismiss_hint(hint_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if hint_key is null or hint_key not in ('capture', 'thread', 'thumbs', 'modes', 'wait_tips') then
    raise exception 'Unknown hint';
  end if;
  update public.profiles set hints_seen = array_append(hints_seen, hint_key)
    where id = auth.uid() and not (hint_key = any(hints_seen));
end;
$$;

create or replace function public.save_revision_feedback(
  p_post_id uuid,
  p_model_comment_id uuid,
  p_fingerprint text,
  p_verdict text
)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb;
begin
  perform 1 from public.posts where id=p_post_id and user_id=auth.uid() and deleted_at is null and status='ready' for update;
  if not found then raise exception 'Meal unavailable' using errcode='42501';end if;
  if p_model_comment_id is null or p_fingerprint is null then raise exception 'Invalid revision' using errcode='22023';end if;
  if p_verdict not in ('up','down') or p_verdict is null then raise exception 'Invalid verdict' using errcode='22023';end if;
  r:=public.feedback_revision(p_post_id);
  if r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'Meal changed' using errcode='PT409';
  end if;
  insert into public.post_feedback(post_id,user_id,verdict,model_comment_id,item_fingerprint,created_at)
  values(p_post_id,auth.uid(),p_verdict,p_model_comment_id,p_fingerprint,now())
  on conflict(post_id,user_id) do update set
    verdict=excluded.verdict,
    model_comment_id=excluded.model_comment_id,
    item_fingerprint=excluded.item_fingerprint,
    created_at=now()
  where public.post_feedback.verdict is distinct from excluded.verdict
     or public.post_feedback.model_comment_id is distinct from excluded.model_comment_id
     or public.post_feedback.item_fingerprint is distinct from excluded.item_fingerprint;
end $$;

create or replace function public.record_meal_report(
  p_post_id uuid,
  p_request_id uuid,
  p_model_comment_id uuid,
  p_fingerprint text,
  p_kind text,
  p_target_item_id uuid,
  p_reason text,
  p_note text,
  p_reasons text[] default null
) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb; shown jsonb; out_id uuid; report_id uuid; previous public.meal_reports;
  resolved_reason text; resolved_reasons text[];
  duration_ms bigint; meal_kind text;
begin
  perform 1 from public.posts where id=p_post_id and user_id=auth.uid() and deleted_at is null and status='ready' for update;
  if not found then raise exception 'Meal unavailable' using errcode='42501';end if;
  if p_request_id is null or p_model_comment_id is null or p_fingerprint is null or p_kind is null or p_reason is null or p_note is null
    or char_length(p_note)>280 then raise exception 'Invalid report' using errcode='22023';end if;

  if p_kind = 'numbers' then
    if p_reason not in ('high','low','wrong_food','other') then
      raise exception 'Invalid report' using errcode='22023';
    end if;
  elsif p_kind = 'down' and p_target_item_id is null then
    if p_reasons is not null and cardinality(p_reasons) > 0 then
      if p_reasons <@ array['too_slow','wrong_food','wrong_numbers','confusing','other']::text[] then
        resolved_reasons := p_reasons;
        resolved_reason := p_reasons[1];
      else
        raise exception 'Invalid report' using errcode='22023';
      end if;
    elsif p_reason in ('too_slow','wrong_food','wrong_numbers','confusing','other') then
      resolved_reason := p_reason;
      resolved_reasons := array[p_reason];
    else
      raise exception 'Invalid report' using errcode='22023';
    end if;
  else
    raise exception 'Invalid report' using errcode='22023';
  end if;

  select * into previous from public.meal_reports where user_id=auth.uid() and request_id=p_request_id;
  if found then
    if previous.post_id is distinct from p_post_id or previous.model_comment_id is distinct from p_model_comment_id
      or previous.fingerprint is distinct from p_fingerprint or previous.kind is distinct from p_kind
      or previous.target_item_id is distinct from p_target_item_id or previous.reason is distinct from coalesce(resolved_reason, p_reason)
      or previous.note is distinct from p_note
      or coalesce(previous.reasons, array[]::text[]) is distinct from coalesce(resolved_reasons, array[]::text[]) then
      raise exception 'Request reused' using errcode='22023';
    end if;
    return previous.id;
  end if;

  r:=public.feedback_revision(p_post_id);
  if r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'Meal changed' using errcode='PT409';
  end if;
  if p_target_item_id is not null and not exists(select 1 from public.current_post_items where post_id=p_post_id and id=p_target_item_id) then
    raise exception 'Invalid target' using errcode='22023';
  end if;

  select case when exists (select 1 from public.post_media m where m.post_id = p.id and m.kind = 'photo') then 'photo' else 'typed' end,
    (
      select round(extract(epoch from (min(j.finished_at) - p.created_at)) * 1000)::bigint
      from public.jobs j
      where j.post_id = p.id and j.kind = 'analyze' and j.status = 'finished' and j.finished_at >= p.created_at
    )
  into meal_kind, duration_ms
  from public.posts p where p.id = p_post_id;
  if duration_ms is null or duration_ms < 0 or duration_ms > 86400000 then
    duration_ms := null;
  end if;

  select jsonb_build_object(
    'items',coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'portion',i.portion_text,
      'portion_grams',i.portion_grams,'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'food_record',public.meal_report_food_identity(n.source_ref,auth.uid()),
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g) order by i.id),'[]'::jsonb),
    'total',jsonb_build_object('calories',sum(n.calories),'protein_g',sum(n.protein_g),'carbs_g',sum(n.carbs_g),'fat_g',sum(n.fat_g)),
    'missing',jsonb_build_object('calories',count(*) filter(where n.calories is null),'protein_g',count(*) filter(where n.protein_g is null),'carbs_g',count(*) filter(where n.carbs_g is null),'fat_g',count(*) filter(where n.fat_g is null)),
    'nutrition_basis','consumed_portion',
    'analysis_duration_ms',duration_ms,
    'meal_kind',meal_kind,
    'free_queue',null
  ) into shown
  from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p_post_id;

  select id into out_id from public.meal_report_outbox where post_id=p_post_id and state in ('pending','not_configured','definitely_not_accepted') and attempts<3 order by created_at,id limit 1 for update;
  if out_id is null then
    insert into public.meal_report_outbox(post_id) values(p_post_id) returning id into out_id;
    insert into public.jobs(post_id,kind,payload) values(null,'report_mail',jsonb_build_object('outboxId',out_id));
  end if;

  insert into public.meal_reports(request_id,post_id,user_id,outbox_id,kind,target_item_id,reason,reasons,note,model_comment_id,fingerprint,snapshot)
  values(p_request_id,p_post_id,auth.uid(),out_id,p_kind,p_target_item_id,coalesce(resolved_reason,p_reason),resolved_reasons,p_note,p_model_comment_id,p_fingerprint,shown)
  returning id into report_id;

  if p_kind='down' then
    insert into public.post_feedback(post_id,user_id,verdict,model_comment_id,item_fingerprint,created_at)
    values(p_post_id,auth.uid(),'down',p_model_comment_id,p_fingerprint,now())
    on conflict(post_id,user_id) do update set
      verdict=excluded.verdict,
      model_comment_id=excluded.model_comment_id,
      item_fingerprint=excluded.item_fingerprint,
      created_at=now();
  end if;
  return report_id;
end $$;

revoke all on function public.record_meal_report(uuid,uuid,uuid,text,text,uuid,text,text,text[]) from public,anon;
grant execute on function public.record_meal_report(uuid,uuid,uuid,text,text,uuid,text,text,text[]) to authenticated;

create or replace function public.admin_feedback_totals(p_actor uuid)
returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'owner') then
    raise exception 'Unavailable' using errcode = '42501';
  end if;
  perform public.admin_begin_view(p_actor, null, 'reports', null);
  with periods(days) as (values (7), (30)),
  votes as (
    select
      pr.days,
      pf.post_id,
      pf.user_id,
      pf.verdict,
      pf.created_at as vote_at,
      coalesce((
        select r.reasons
        from public.meal_reports r
        where r.post_id = pf.post_id
          and r.user_id = pf.user_id
          and r.kind = 'down'
          and r.model_comment_id = pf.model_comment_id
          and r.fingerprint = pf.item_fingerprint
        order by r.created_at desc
        limit 1
      ), null) as reasons,
      greatest(
        pf.created_at,
        coalesce((
          select max(r.created_at)
          from public.meal_reports r
          where r.post_id = pf.post_id and r.user_id = pf.user_id and r.kind = 'down'
        ), pf.created_at)
      ) as activity_at
    from periods pr
    cross join public.post_feedback pf
    join public.posts p on p.id = pf.post_id and p.deleted_at is null
  ),
  in_window as (
    select * from votes v where v.activity_at >= now() - make_interval(days => v.days)
  ),
  down_votes as (
    select days, post_id, user_id, reasons from in_window where verdict = 'down'
  ),
  -- Every reason a person ticked counts once, so the reasons can add up to more than the thumbs-downs.
  reason_groups as (
    select days, key, count(*)::int as count
    from down_votes
    cross join lateral unnest(array[
      case when coalesce(cardinality(reasons), 0) = 0 then 'no_reason' end,
      case when reasons && array['too_slow']::text[] then 'too_slow' end,
      case when reasons && array['wrong_food', 'wrong_numbers']::text[] then 'data_wrong' end,
      case when reasons && array['confusing', 'other']::text[] then 'other_reason' end
    ]) key
    where key is not null
    group by days, key
  ),
  tallies as (
    select days, 'thumbs_up' as key, count(*)::int as count
    from in_window
    where verdict = 'up' and vote_at >= now() - make_interval(days => days)
    group by days
    union all
    select days, 'thumbs_down', count(*)::int from down_votes group by days
    union all
    select days, key, count from reason_groups
  )
  select coalesce(jsonb_agg(jsonb_build_object('days', days, 'key', key, 'count', count) order by days, key), '[]'::jsonb)
  into result from tallies;
  return result;
end $$;

revoke all on function public.admin_feedback_totals(uuid) from public, anon, authenticated;
grant execute on function public.admin_feedback_totals(uuid) to service_role;

-- The Reports page: thumbs-downs and wrong-number reports, each newest first. A thumbs-down without reasons has no report of its own;
-- it is listed from the vote. A photo is named only when others may see it.
create or replace function public.admin_report_lists(p_actor uuid, p_down integer default 25, p_numbers integer default 25)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare result jsonb;
begin
  if p_down is null or p_numbers is null or p_down not between 1 and 1000 or p_numbers not between 1 and 1000 then
    raise exception 'Unavailable' using errcode = '22023';
  end if;
  perform public.admin_begin_view(p_actor, null, 'reports', null);
  with entries as (
    select r.id, r.post_id, r.user_id, r.kind, r.reason, r.reasons, r.note, r.created_at,
      case when (r.snapshot->>'analysis_duration_ms') ~ '^[0-9]{1,8}$' then (r.snapshot->>'analysis_duration_ms')::int end as duration_ms,
      r.snapshot->>'meal_kind' as meal_kind
    from public.meal_reports r
    union all
    select null, pf.post_id, pf.user_id, 'down', 'none', null, '', pf.created_at,
      (select case when ms between 0 and 86400000 then ms::int end from (
        select round(extract(epoch from (min(j.finished_at) - p.created_at)) * 1000)::bigint as ms
        from public.jobs j where j.post_id = p.id and j.kind = 'analyze' and j.status = 'finished' and j.finished_at >= p.created_at
      ) took),
      case when exists (select 1 from public.post_media m where m.post_id = p.id and m.kind = 'photo') then 'photo' else 'typed' end
    from public.post_feedback pf
    join public.posts p on p.id = pf.post_id and p.deleted_at is null
    where pf.verdict = 'down' and not exists (
      select 1 from public.meal_reports r where r.post_id = pf.post_id and r.user_id = pf.user_id and r.kind = 'down'
        and r.model_comment_id = pf.model_comment_id and r.fingerprint = pf.item_fingerprint)
  ), page as (
    (select * from entries where kind = 'down' and public.photo_screen_report_allows(post_id, p_actor)
      order by created_at desc, id desc nulls last, post_id limit p_down + 1)
    union all
    (select * from entries where kind = 'numbers' and public.photo_screen_report_allows(post_id, p_actor)
      order by created_at desc, id desc limit p_numbers + 1)
  ), shown as (
    select e.kind, e.created_at, e.id, e.post_id, jsonb_build_object(
      'id', e.id, 'post_id', e.post_id, 'user_id', e.user_id, 'handle', pr.handle, 'kind', e.kind,
      'reason', e.reason, 'reasons', e.reasons, 'note', e.note, 'created_at', e.created_at,
      'analysis_duration_ms', e.duration_ms, 'meal_kind', e.meal_kind,
      'meal_caption', coalesce(p.caption, ''), 'meal_deleted', (p.id is null or p.deleted_at is not null),
      'photo_id', case when p.deleted_at is null then (
        select m.id from public.post_media m join public.shown_photos v on v.id = m.id
        join public.shown_meals s on s.id = m.post_id
        where m.post_id = p.id order by m.position, m.id limit 1) end
    ) as entry
    from page e
    left join public.profiles pr on pr.id = e.user_id
    left join public.posts p on p.id = e.post_id
  )
  select jsonb_build_object(
    'down', coalesce(jsonb_agg(entry order by created_at desc, id desc nulls last, post_id) filter (where kind = 'down'), '[]'::jsonb),
    'numbers', coalesce(jsonb_agg(entry order by created_at desc, id desc) filter (where kind = 'numbers'), '[]'::jsonb))
  into result from shown;
  return result;
end $$;

revoke all on function public.admin_report_lists(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_report_lists(uuid, integer, integer) to service_role;

create or replace function public.admin_read_reports(
  p_actor uuid,
  p_post_id uuid default null,
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 25
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare result jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 or ((p_before is null) <> (p_before_id is null)) then
    raise exception 'Unavailable' using errcode = '22023';
  end if;
  perform public.admin_begin_view(p_actor, null, 'reports', p_post_id);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'post_id', r.post_id,
    'user_id', r.user_id,
    'handle', pr.handle,
    'kind', r.kind,
    'reason', r.reason,
    'reasons', r.reasons,
    'note', r.note,
    'target_item_id', r.target_item_id,
    'created_at', r.created_at,
    'mail_state', o.state,
    'mail_attempts', o.attempts,
    'completed_at', o.completed_at,
    'opened_at', r.opened_at,
    'analysis_duration_ms', (
      case
        when r.snapshot ? 'analysis_duration_ms'
          and (r.snapshot->>'analysis_duration_ms') ~ '^[0-9]+$'
          and (r.snapshot->>'analysis_duration_ms')::bigint between 0 and 86400000
        then (r.snapshot->>'analysis_duration_ms')::int
        else null
      end
    ),
    'meal_kind', r.snapshot->>'meal_kind',
    'meal_caption', coalesce(p.caption, ''),
    'meal_deleted', (p.id is null or p.deleted_at is not null)
  ) order by r.created_at desc, r.id desc), '[]'::jsonb)
  into result
  from (
    select *
    from public.meal_reports
    where public.photo_screen_report_allows(post_id, p_actor)
      and (p_post_id is null or post_id = p_post_id)
      and (p_before is null or (created_at, id) < (p_before, p_before_id))
    order by created_at desc, id desc
    limit p_limit + 1
  ) r
  join public.meal_report_outbox o on o.id = r.outbox_id
  left join public.profiles pr on pr.id = r.user_id
  left join public.posts p on p.id = r.post_id;
  return result;
end $$;

revoke all on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer) from public, anon, authenticated;
grant execute on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer) to service_role;

notify pgrst, 'reload schema';

commit;