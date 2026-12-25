-- AUTHORED / UNRUN. #1597: thumbs-down vote without auto report; send creates one row.
begin;
set local client_encoding = 'UTF8';
set local statement_timeout = '30s';
set local lock_timeout = '1s';
do $test$
declare
  u uuid := gen_random_uuid();
  p uuid := gen_random_uuid();
  model uuid := gen_random_uuid();
  rev jsonb;
  request uuid := gen_random_uuid();
  report uuid;
begin
  if current_setting('server_encoding') <> 'UTF8' then raise exception 'UTF8 required'; end if;
  insert into auth.users (id) values (u);
  insert into public.profiles (id, handle, role) values (u, 'tap-' || u, 'user');
  insert into public.posts (id, user_id, status, created_at) values (p, u, 'ready', now() - interval '42 seconds');
  insert into public.post_comments (id, post_id, author, body) values (model, p, 'model', '{}');
  insert into public.post_items (post_id, name, source) values (p, 'Rice', 'model');
  insert into public.jobs (post_id, kind, status, finished_at) values (p, 'analyze', 'finished', now() - interval '12 seconds');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
  rev := public.feedback_revision(p);
  perform public.save_revision_feedback(p, model, rev->>'fingerprint', 'down');
  if (select count(*) from public.meal_reports where post_id = p) <> 0 then raise exception 'down vote alone filed a report'; end if;
  if (select verdict from public.post_feedback where post_id = p and user_id = u) is distinct from 'down' then raise exception 'vote not saved'; end if;
  report := public.record_meal_report(
    p, request, model, rev->>'fingerprint', 'down', null, 'too_slow', 'note text',
    array['too_slow','wrong_food']::text[]
  );
  if (select count(*) from public.meal_reports where post_id = p) <> 1 then raise exception 'send must leave exactly one report'; end if;
  if (select count(*) from public.meal_reports where id = report and kind = 'down' and reasons = array['too_slow','wrong_food']::text[]) <> 1 then
    raise exception 'reasons not saved';
  end if;
  if (select snapshot->>'meal_kind' from public.meal_reports where id = report) is null then raise exception 'meal_kind missing'; end if;
  if (select (snapshot->>'analysis_duration_ms')::int from public.meal_reports where id = report) is null then raise exception 'duration missing'; end if;
  perform public.record_meal_report(
    p, request, model, rev->>'fingerprint', 'down', null, 'too_slow', 'note text',
    array['too_slow','wrong_food']::text[]
  );
  if (select count(*) from public.meal_reports where post_id = p) <> 1 then raise exception 'duplicate request id created second row'; end if;
end $test$;
rollback;