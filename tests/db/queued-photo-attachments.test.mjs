import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {fixture, run} from './sharing-helpers.mjs';

test('attachments publish during processing, respect cap, and claim in order', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  const stages = Array.from({length: 4}, randomUUID);
  run(`
    ${sql}
    do $proof$
    declare
      target public.posts;
      reservation public.post_photo_attachments;
      claimed public.jobs;
      photo_ids uuid[] := '{}';
      initial_job uuid;
      source text;
      n integer;
    begin
      for n in 1..4 loop
        source:='${owner}/'||(array[${stages.map(id => `'${id}'`).join(',')}])[n]||'/0.jpg';
        insert into storage.objects(bucket_id,name)
          values('media',source),('media',replace(source,'.jpg','.feed.jpg'));
        insert into public.jobs(kind,priority,run_after,payload)
          values('media_cleanup',200,now()+interval '3 hours',
            jsonb_build_object('owner_id','${owner}','deleted_post_id',split_part(source,'/',2)));
      end loop;

      insert into public.jobs(post_id,kind,status,priority)
        values('${meal}','analyze','queued',100) returning id into initial_job;
      for n in 1..2 loop
        source:='${owner}/'||(array[${stages.map(id => `'${id}'`).join(',')}])[n]||'/0.jpg';
        reservation:=public.prepare_post_photo_attachment('${meal}','${owner}',source,n=2);
        insert into storage.objects(bucket_id,name)
          values('media',reservation.target_path),('media',replace(reservation.target_path,'.jpg','.feed.jpg'));
        photo_ids:=array_append(photo_ids,public.complete_post_photo_attachment(reservation.id,'${owner}',400,400));
      end loop;
      if (select count(*) from public.post_media where post_id='${meal}')<>2 then
        raise exception 'Photos did not publish immediately';
      end if;
      claimed:=public.claim_post_job(clock_timestamp(),true);
      if claimed.id is distinct from initial_job then raise exception 'Attachment bypassed initial job'; end if;
      if (public.claim_post_job(clock_timestamp(),true)).id is not null then raise exception 'Two concurrent meal jobs'; end if;
      update public.jobs set status='finished' where id=initial_job;
      update public.posts set analysis_initialized_at=now(),status='ready' where id='${meal}';
      select * into target from public.posts where id='${meal}';
      if target.status<>'processing' then raise exception 'Meal became ready while attachments waited'; end if;
      claimed:=public.claim_post_job(clock_timestamp(),true);
      if claimed.kind<>'correct' or claimed.payload->>'attachment_photo_id'<>photo_ids[1]::text then
        raise exception 'Wrong first attached photo';
      end if;
      perform public.fail_job(claimed.id,'test terminal photo failure',false);
      if not exists(select 1 from public.post_media where id=photo_ids[1] and attachment_analysis_failed) then
        raise exception 'Failed photo not flagged';
      end if;
      claimed:=public.claim_post_job(clock_timestamp(),true);
      if claimed.kind<>'remainder' or claimed.payload->>'attachment_photo_id'<>photo_ids[2]::text then
        raise exception 'Leftovers did not follow earlier work';
      end if;
      update public.jobs set status='finished' where id=claimed.id;
      update public.posts set status='ready' where id='${meal}';
      if not exists(select 1 from public.posts where id='${meal}' and status='ready') then
        raise exception 'Meal did not finish after queue drained';
      end if;

      insert into public.post_media(post_id,storage_path,kind,position)
      select '${posts.only_me}','${owner}/${posts.only_me}/'||i||'.jpg','photo',i
      from generate_series(0,98) i;
      source:='${owner}/${stages[2]}/0.jpg';
      reservation:=public.prepare_post_photo_attachment('${posts.only_me}','${owner}',source,false);
      insert into storage.objects(bucket_id,name)
        values('media',reservation.target_path),('media',replace(reservation.target_path,'.jpg','.feed.jpg'));
      perform public.complete_post_photo_attachment(reservation.id,'${owner}',400,400);
      if (select count(*) from public.post_media where post_id='${posts.only_me}')<>100 then
        raise exception '100th attachment did not publish';
      end if;
      begin
        perform public.prepare_post_photo_attachment('${posts.only_me}','${owner}','${owner}/${stages[3]}/0.jpg',false);
        raise exception '101st attachment accepted';
      exception when sqlstate '22023' then
        if sqlerrm<>'Meal photo limit reached' then raise; end if;
      end;
    end $proof$;
  `);
});
