begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
-- Exclude old writers before either absence check; retain locks through DDL.
lock table public.composer_drink_readings, public.freeze_reports in access exclusive mode;
-- #1368/#1500/#1489: after0082/0084/0087. Production apply needs its
-- separately ordered snapshot and read-back. Never discard unreviewed rows.
do $$begin
 if exists(select 1 from public.composer_drink_readings) then
  raise exception 'Retired drink readings require an explicit data disposition before removal' using errcode='22023';
 end if;
 if exists(select 1 from public.freeze_reports where events @> '[{"name":"screen","value":"sign-in"}]'::jsonb) then
  raise exception 'Retired diagnostic events require an explicit data disposition before removal' using errcode='22023';
 end if;
end$$;
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,jsonb,jsonb,text);
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb,text);
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb);
drop function if exists public.publish_composer_drinks(uuid,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,jsonb,jsonb,text);
drop function if exists public.publish_composer_drinks(uuid,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb);
drop function if exists public.correct_composer_drinks(uuid,uuid,jsonb,jsonb);
drop table if exists public.composer_drink_readings;
create or replace function public.freeze_report_events_valid(events jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  event jsonb;
  allowed constant jsonb := '{"page-load":[],"screen":["feed","post","days","search","profile","about","deleted","agents","admin","welcome","sign-up","handle","reset","other"],"visibility":["visible","hidden"],"update":["found","waiting","deferred","reloading"],"camera":["opening","ready","closed","failed:NotAllowedError","failed:NotFoundError","failed:NotReadableError","failed:OverconstrainedError","failed:AbortError","failed:SecurityError","failed:InvalidStateError","failed:NotSupportedError","failed:other"],"sheet":["capture-open","capture-close"]}'::jsonb;
  name text;
  stamp numeric;
begin
  if jsonb_typeof(events) is distinct from 'array' then return false; end if;
  if jsonb_array_length(events) > 20 then return false; end if;
  for event in select value from jsonb_array_elements(events) loop
    if jsonb_typeof(event) is distinct from 'object' then return false; end if;
    if event - array['t','name','value'] <> '{}'::jsonb then return false; end if;
    if jsonb_typeof(event->'t') is distinct from 'number' or jsonb_typeof(event->'name') is distinct from 'string' then return false; end if;
    stamp := (event->>'t')::numeric;
    if stamp < 0 or stamp > 8640000000000000 or mod(stamp,1) <> 0 then return false; end if;
    name := event->>'name';
    if not (allowed ? name) then return false; end if;
    if name = 'page-load' then
      if event ? 'value' then return false; end if;
    else
      if jsonb_typeof(event->'value') is distinct from 'string' then return false; end if;
      if not ((allowed->name) ? (event->>'value')) then return false; end if;
    end if;
  end loop;
  return true;
end;
$$;

notify pgrst,'reload schema';

commit;
