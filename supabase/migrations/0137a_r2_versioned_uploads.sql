-- Keep old reservations on their original paths. The app opts in only for new drafts.
alter table public.post_upload_drafts add column upload_generation uuid;

alter function public.publish_authored_post(text,jsonb,text) rename to publish_authored_post_before_upload_generations;
revoke all on function public.publish_authored_post_before_upload_generations(text,jsonb,text) from public, anon, authenticated, service_role;

create function public.publish_authored_post(p_kind text,p_args jsonb,p_author_locale text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; operation uuid; owner_id uuid; new_draft boolean; generation uuid;
begin
 if p_kind is distinct from 'upload_reserve' or p_args->'p_versioned_upload' is distinct from 'true'::jsonb then
   return public.publish_authored_post_before_upload_generations(p_kind,p_args,p_author_locale);
 end if;
 operation := (p_args->>'p_operation_id')::uuid;
 owner_id := (p_args->>'p_user_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended(operation::text,0));
 new_draft := not exists(select 1 from public.post_upload_drafts where id=operation);
 result := public.publish_authored_post_before_upload_generations(p_kind,p_args,p_author_locale);
 if (result->>'published')::boolean then return result; end if;
 if new_draft and jsonb_array_length(p_args->'p_shots') > 0 then
   update public.post_upload_drafts set upload_generation=gen_random_uuid()
    where id=operation and user_id=owner_id and not published;
 end if;
 select upload_generation into generation from public.post_upload_drafts
   where id=operation and user_id=owner_id and not published;
 return result || jsonb_build_object('upload_generation',generation);
end $$;
revoke all on function public.publish_authored_post(text,jsonb,text) from public, anon, authenticated;
grant execute on function public.publish_authored_post(text,jsonb,text) to service_role;

create or replace function public.publish_uploaded_post_before_saved(p_operation_id uuid,p_user_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.post_upload_drafts; s jsonb; path text; directory text; cleanup_status text; cleanup_due timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  select * into d from public.post_upload_drafts where id=p_operation_id and user_id=p_user_id for update;
  if not found then raise exception 'Draft not found' using errcode='42501'; end if;
  if d.published then
    if not exists(select 1 from public.posts where id=d.id and user_id=p_user_id) then raise exception 'Post was removed' using errcode='22023'; end if;
    return d.id;
  end if;
  if d.cleanup_job_id is not null then
    select status,run_after into cleanup_status,cleanup_due from public.jobs where id=d.cleanup_job_id for update;
    if not found or cleanup_status<>'queued' or cleanup_due<=clock_timestamp() then raise exception 'Upload draft expired; select the photos again' using errcode='22023'; end if;
  end if;
  directory := p_user_id::text || '/' || d.id::text || '/';
  if d.upload_generation is not null then
    directory := directory || 'photos/' || d.upload_generation::text || '/';
  end if;
  for s in select value from jsonb_array_elements(d.shots) loop
    path:=directory||(s->>'position')||'.jpg';
    if not exists(select 1 from storage.objects where bucket_id='media' and name=path and coalesce((metadata->>'size')::bigint,0)>0)
       or not exists(select 1 from storage.objects where bucket_id='media' and name=regexp_replace(path,'[.]jpg$','.feed.jpg') and coalesce((metadata->>'size')::bigint,0)>0) then
      raise exception 'Photo upload is incomplete; retry the upload' using errcode='22023';
    end if;
  end loop;
  insert into public.posts(id,user_id,caption,eaten_at,status) values(d.id,d.user_id,d.caption,d.eaten_at,'queued');
  if d.location is not null then
    insert into public.post_locations(post_id,lat,lng,accuracy_m) values(d.id,(d.location->>'lat')::double precision,(d.location->>'lng')::double precision,(d.location->>'accuracy_m')::double precision);
  end if;
  for s in select value from jsonb_array_elements(d.shots) loop
    insert into public.post_media(post_id,storage_path,position,width,height,phash)
    values(d.id,directory||(s->>'position')||'.jpg',(s->>'position')::integer,(s->>'width')::integer,(s->>'height')::integer,(s->>'phash')::bigint);
  end loop;
  insert into public.jobs(id,post_id,kind,priority,status) values(d.id,d.id,'analyze',100,'queued');
  -- The cleanup row is already locked and verified queued; publication makes it unnecessary.
  if d.cleanup_job_id is not null then
    delete from public.jobs where id=d.cleanup_job_id and status='queued';
  end if;
  -- Keep only the ownership/idempotency tombstone, never a second meal payload.
  update public.post_upload_drafts set published=true,caption='',location=null,shots='[]'::jsonb,eaten_at=null,cleanup_job_id=null where id=d.id;
  return d.id;
end $$;

create or replace function public.protect_generated_card_media() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon') and
    ((tg_op <> 'DELETE' and new.kind = 'card') or (tg_op <> 'INSERT' and old.kind = 'card')) then
    raise exception 'Generated card media is server managed' using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon') and tg_op <> 'DELETE' and
    (new.position < 0 or (
      new.storage_path is distinct from auth.uid()::text || '/' || new.post_id::text || '/' || new.position::text || '.jpg'
      and not coalesce((tg_op = 'UPDATE' and new.storage_path = old.storage_path
        and new.post_id = old.post_id and new.position = old.position
        and new.storage_path ~ ('^' || auth.uid()::text || '/' || new.post_id::text ||
          '/photos/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/' || new.position::text || '[.]jpg$')), false)
    )) then
    raise exception 'Photo path must belong to this owner and meal' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.prepare_post_photo_attachment(p_post_id uuid,p_user_id uuid,p_stage_path text,p_not_eaten boolean)
returns public.post_photo_attachments language plpgsql security definer set search_path=public,pg_temp as $$
declare row public.post_photo_attachments; current_status text; pos integer; cleanup uuid; stage_cleanup public.jobs;
begin
 select status into current_status from public.posts where id=p_post_id and user_id=p_user_id for update;
 if not found then raise exception 'Post not found' using errcode='42501';end if;
 -- #684: only drinks typed in the drink sheet are fixed when posted (0029). A drink or a caffeine row that the
 -- meal's own foods produce is rebuilt from them, so a leftovers photo may change it.
 if exists(select 1 from public.intake_logs where post_id=p_post_id and source='sheet') then raise exception 'Drink amounts were recorded when posted' using errcode='55000';end if;
 select * into row from public.post_photo_attachments where stage_path=p_stage_path for update;
 if found then
  if row.post_id<>p_post_id or row.user_id<>p_user_id or row.not_eaten<>p_not_eaten then raise exception 'Photo already claimed' using errcode='22023';end if;
  return row;
 end if;
 if current_status<>'ready' then raise exception 'Wait for this meal to be ready' using errcode='55000';end if;
 if p_not_eaten is null then raise exception 'Photo type required' using errcode='22023';end if;
 if p_stage_path !~ ('^'||p_user_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/0[.]jpg$') then raise exception 'Invalid staged photo' using errcode='22023';end if;
 select * into stage_cleanup from public.jobs where kind='media_cleanup' and payload->>'owner_id'=p_user_id::text and payload->>'deleted_post_id'=split_part(p_stage_path,'/',2) for update;
 if not found or stage_cleanup.status<>'queued' or stage_cleanup.run_after<=clock_timestamp() then raise exception 'Photo stage expired' using errcode='22023';end if;
 if not exists(select 1 from storage.objects where bucket_id='media' and name=p_stage_path) or not exists(select 1 from storage.objects where bucket_id='media' and name=replace(p_stage_path,'.jpg','.feed.jpg')) then raise exception 'Photo upload incomplete' using errcode='22023';end if;
 if (select count(*) from public.post_media where post_id=p_post_id and kind='photo')>=8 then raise exception 'A meal has at most eight photos' using errcode='22023';end if;
 select coalesce(max(position),-1)+1 into pos from (select position from public.post_media where post_id=p_post_id and kind='photo' union all select position from public.post_photo_attachments where post_id=p_post_id) positions;
 insert into public.post_photo_attachments(post_id,user_id,stage_path,target_path,position,not_eaten)
 values(p_post_id,p_user_id,p_stage_path,p_user_id::text||'/'||p_post_id::text||'/photos/'||split_part(p_stage_path,'/',2)||'/'||pos::text||'.jpg',pos,p_not_eaten) returning * into row;
 insert into public.jobs(post_id,kind,priority,status,run_after,payload) values(null,'media_cleanup',200,'queued',now()+interval '3 hours',jsonb_build_object('owner_id',p_user_id,'deleted_post_id',p_post_id,'paths',jsonb_build_array(row.target_path,replace(row.target_path,'.jpg','.feed.jpg')),'exact',true,'attachment_id',row.id)) returning id into cleanup;
 update public.post_photo_attachments set cleanup_job_id=cleanup where id=row.id returning * into row;
 return row;
end $$;
