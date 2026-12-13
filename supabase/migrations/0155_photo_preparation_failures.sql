begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';

-- The previous check guarantees all existing rows are attachments, which this
-- replacement accepts. PostgreSQL enforces the new check on inserts and updates.
alter table public.upload_failures
  drop constraint upload_failures_kind_check,
  add constraint upload_failures_kind_check check (
    kind = 'attachment' or (
      kind in ('new-meal', 'label', 'profile-photo')
      and stage = 'encode'
      and post_id is null and status is null and user_agent is null
      and bytes is not null and detail is not null
      and detail in ('photoPreparationFailed', 'photoDecodeFailed', 'photoExportFailed', 'photoCanvasFailed')
    )
  ) not valid;

create or replace function public.admin_console_errors(p_from timestamptz,p_until timestamptz) returns table(id uuid,user_id uuid,post_id uuid,at timestamptz,area text,code text)
language sql stable security definer set search_path=public,pg_temp as $$
 select j.id,p.user_id,p.id,coalesce(j.finished_at,j.started_at,j.created_at),j.kind,
 public.admin_error_code(j.error)
 from public.jobs j join public.posts p on p.id=j.post_id where j.status='error' and p.deleted_at is null and coalesce(j.finished_at,j.started_at,j.created_at)>=p_from and coalesce(j.finished_at,j.started_at,j.created_at)<=p_until
 union all select c.id,p.user_id,p.id,c.started_at,c.kind,
 case when c.kind in('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','mext') then c.kind||coalesce(' '||substring(c.error from E'\\(status ([0-9]{3})\\)$'),'') end
 from public.model_calls c join public.posts p on p.id=c.post_id where c.error is not null and p.deleted_at is null and c.started_at>=p_from and c.started_at<=p_until
 union all
 select f.id,f.user_id,f.post_id,f.created_at,'upload',
   case when f.kind = 'attachment' then 'upload' else f.kind || '/' || f.detail end
 from public.upload_failures f left join public.posts p on p.id=f.post_id
 where f.created_at>=p_from and f.created_at<=p_until
   and (f.post_id is null or (p.user_id=f.user_id and p.deleted_at is null))
$$;

commit;
