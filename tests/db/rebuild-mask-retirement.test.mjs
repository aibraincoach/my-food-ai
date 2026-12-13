import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';

function run(sql) {
  const connection = process.env.TEST_SQL_DATABASE_URL;
  const url = new URL(connection);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.pathname === '/postgres');
  execFileSync('/usr/pgsql-17/bin/psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', connection], {
    input: `begin; set local statement_timeout='5s'; set local lock_timeout='1s'; ${sql} rollback;`,
    timeout: 10000,
  });
}

const setup = `
declare
  owner uuid := gen_random_uuid();
  meal uuid := gen_random_uuid();
  first_photo uuid := gen_random_uuid();
  next_photo uuid := gen_random_uuid();
  rebuild uuid;
  prefix text := owner::text || '/' || meal::text;
  previous text := prefix || '/masks/0.png';
  base_only text := prefix || '/masks/1.png';
begin
  insert into auth.users(id) values(owner);
  insert into public.profiles(id,handle) values(owner,'mask_'||left(owner::text,8));
  insert into public.posts(id,user_id,caption,status,removal_analysis_base)
  values(meal,owner,'fixture','ready',jsonb_build_object('food_photo_ids','[]'::jsonb,'rows',
    jsonb_build_array(jsonb_build_object('mask_path',base_only))));
  insert into public.post_items(post_id,name,source,mask_path)
  values(meal,'fixture','model',previous);
  insert into public.post_media(id,post_id,position,storage_path) values
    (first_photo,meal,0,prefix||'/0.jpg'),(next_photo,meal,1,prefix||'/1.jpg'),
    (gen_random_uuid(),meal,2,prefix||'/2.jpg');
`;

for (const photo of ['first_photo', 'next_photo']) {
  test(`removal of ${photo} snapshots masks and queues retirement after commit`, () => {
    run(`do $$${setup}
      perform set_config('request.jwt.claim.sub',owner::text,true);
      if not public.owner_remove_post_data('media',${photo}) then raise exception 'Removal was not accepted'; end if;
      select id into rebuild from public.jobs where post_id=meal and kind='recompute'
        and payload->'rebuild_mask_paths'=jsonb_build_array(previous,base_only);
      if rebuild is null then raise exception 'Rebuild did not snapshot both masks'; end if;
      update public.jobs set status='running' where id=rebuild;
      if exists(select 1 from public.jobs where payload ? 'retire_mask_paths' and payload->>'deleted_post_id'=meal::text)
        then raise exception 'Retirement queued before successful commit'; end if;
      update public.jobs set status='finished',payload=payload||'{"removal_rebuilt":true}' where id=rebuild;
      if not exists(select 1 from public.jobs where payload->'retire_mask_paths'=jsonb_build_array(previous,base_only)
        and payload->>'deleted_post_id'=meal::text and payload->>'rebuild_mask_job_id'=rebuild::text)
        then raise exception 'Committed rebuild did not queue retirement'; end if;
    end $$;`);
  });
}

test('addition keeps historical and retained-base masks in the reference check', () => {
  run(`do $$${setup}
    insert into public.jobs(post_id,kind,status,payload) values(meal,'correct','running','{"photo_added":true}') returning id into rebuild;
    update public.jobs set status='finished',payload=payload||'{"correction_applied":true}' where id=rebuild;
    if not exists(select 1 from public.jobs where payload->'retire_mask_paths'=jsonb_build_array(previous,base_only)
      and payload->>'deleted_post_id'=meal::text and payload->>'rebuild_mask_job_id'=rebuild::text)
      then raise exception 'Committed addition did not schedule retirement'; end if;
    update public.post_items set superseded_at=now() where post_id=meal;
    if public.referenced_rebuild_masks(array[previous,base_only,prefix||'/masks/2.png']) is distinct from array[previous,base_only]
      then raise exception 'Committed mask references were lost'; end if;
  end $$;`);
});

test('retries leave masks intact and terminal failure queues only its own namespace', () => {
  run(`do $$${setup}
    insert into public.jobs(post_id,kind,status,payload,attempts)
    values(meal,'recompute','running','{"food_photo_removed":true}',1) returning id into rebuild;
    for attempt in 1..3 loop
      update public.jobs set status='running',attempts=attempt where id=rebuild;
      perform public.fail_job(rebuild,'fixture failed',true);
      if attempt<3 and exists(select 1 from public.jobs where payload->>'rebuild_mask_job_id'=rebuild::text)
        then raise exception 'Retry queued terminal cleanup'; end if;
    end loop;
    if (select count(*) from public.jobs where payload->>'rebuild_mask_job_id'=rebuild::text
       and payload->>'deleted_post_id'=meal::text and not payload ? 'retire_mask_paths')<>1
      then raise exception 'Terminal failure did not queue its own mask cleanup'; end if;
    if public.referenced_rebuild_masks(array[previous,base_only]) is distinct from array[previous,base_only]
      then raise exception 'Terminal status changed committed masks'; end if;
  end $$;`);
});
