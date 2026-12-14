import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {connection, fixture, run} from './sharing-helpers.mjs';

test('an empty recovery correction does not present an unanswered initial question as ready', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    do $proof$
    declare
      photo uuid;
      job public.jobs;
      question jsonb := '{"question":"What did you eat?","short":"No food found","options":[]}';
      summary jsonb := '{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0},"approximations":[],"unavailable":[]}}';
    begin
      insert into public.post_media(post_id,storage_path,kind,position)
        values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into photo;
      insert into public.jobs(post_id,kind,status,priority,payload)
        values('${meal}','correct','queued',100,jsonb_build_object(
          'attachment_photo_id',photo,'attachment_position',0,
          'added_media_id',photo,'photo_added',true,'photo_in_initial_recovery',true));
      job := public.claim_post_job(clock_timestamp(),true);
      if job.post_id is distinct from '${meal}'::uuid then raise exception 'Expected owned recovery job'; end if;
      perform public.persist_analysis_with_facts('${meal}',job.id,'[]',summary,question,null,null,false,false,null);
      if not public.complete_empty_correction('${meal}',job.id) then raise exception 'Empty recovery failed'; end if;
      if (public.publish_results_card('${meal}','unchanged','unused',1080,job.id)->>'published')::boolean then
        raise exception 'Card publication hid the question';
      end if;
      if public.mark_post_ready('${meal}',job.id) then raise exception 'Card failure fallback hid the question'; end if;
      if not exists(select 1 from public.posts where id='${meal}' and status='needs_input' and needs_input=question) then
        raise exception 'Recovery did not leave the question available for the owner';
      end if;
    end $proof$;
  `);
});

test('failure of the last attachment restores the initialized meal or its open question', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    do $proof$
    declare
      photo uuid;
      job public.jobs;
      question jsonb := '{"question":"What did you eat?","short":"Clarification needed","options":[]}';
      pending_question jsonb;
      expected_status text;
    begin
      foreach pending_question in array array[null::jsonb,question] loop
        expected_status := case when pending_question is null then 'ready' else 'needs_input' end;
        update public.posts set analysis_initialized_at=clock_timestamp(),status='processing',
          needs_input=pending_question where id='${meal}';
        insert into public.post_media(post_id,storage_path,kind,position)
          values('${meal}','${owner}/${meal}/'||expected_status||'.jpg','photo',
            case when pending_question is null then 0 else 1 end) returning id into photo;
        insert into public.jobs(post_id,kind,status,priority,payload)
          values('${meal}','correct','queued',-30000,jsonb_build_object(
            'attachment_photo_id',photo,'attachment_position',0,'added_media_id',photo,'photo_added',true));
        job := public.claim_post_job(clock_timestamp(),true);
        if job.post_id is distinct from '${meal}'::uuid then raise exception 'Expected the last attachment job'; end if;
        perform public.fail_job(job.id,'Unrecoverable photo',false);
        if not exists(select 1 from public.post_media where id=photo and attachment_analysis_failed) then
          raise exception 'The final failed photo was not flagged';
        end if;
        if not exists(select 1 from public.posts where id='${meal}' and status=expected_status
            and needs_input is not distinct from pending_question and fail_reason is null) then
          raise exception 'Final attachment failure hid an open question or a committed result';
        end if;
      end loop;
    end $proof$;
  `);
});

test('an added-photo question retains the prior meal revision and is not its own answer', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    do $proof$
    declare
      photo uuid;
      later_photo uuid;
      item uuid;
      job public.jobs;
      answer public.post_comments;
      question jsonb := '{"question":"What is in the new photo?","short":"Clarification needed","options":[]}';
      later_question jsonb := '{"question":"Is there soup in the first addition?","short":"Clarification needed","options":[]}';
      base jsonb := '{"food_photo_ids":[],"rows":[]}';
      summary jsonb := '{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":130,"protein_g":3,"carbs_g":23,"fat_g":3},"approximations":[],"unavailable":[]}}';
      reply_items jsonb;
      current_items uuid[];
    begin
      insert into public.post_media(post_id,storage_path,kind,position)
        values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into photo;
      insert into public.post_items(post_id,name,portion_grams,source)
        values('${meal}','Toast',100,'model') returning id into item;
      insert into public.item_nutrition(post_item_id,calories) values(item,100);
      update public.posts set analysis_initialized_at=clock_timestamp(),removal_analysis_base=base where id='${meal}';
      insert into public.jobs(post_id,kind,status,priority,payload)
        values('${meal}','correct','queued',100,jsonb_build_object(
          'attachment_photo_id',photo,'attachment_position',0,'added_media_id',photo,
          'photo_added',true,'correction_from_sequence',0));
      job := public.claim_post_job(clock_timestamp(),true);
      insert into public.post_media(post_id,storage_path,kind,position)
        values('${meal}','${owner}/${meal}/1.jpg','photo',1) returning id into later_photo;
      insert into public.jobs(post_id,kind,status,priority,payload)
        values('${meal}','correct','queued',100,jsonb_build_object(
          'attachment_photo_id',later_photo,'attachment_position',1,'added_media_id',later_photo,
          'photo_added',true,'correction_from_sequence',1));
      if not public.persist_food_photo_question('${meal}',job.id,array[item],question,array[photo]) then
        raise exception 'Attachment question was not saved';
      end if;
      if public.persist_food_photo_question('${meal}',job.id,array[item],question,array[photo]) then
        raise exception 'Attachment question was saved twice';
      end if;
      if not exists(select 1 from public.posts where id='${meal}' and status='processing'
          and needs_input=question and removal_analysis_base=base)
        or not exists(select 1 from public.current_post_items where id=item and post_id='${meal}')
        or not exists(select 1 from public.jobs where id=job.id and payload->>'needs_input_question'='true'
          and payload->'question_photo_ids'=to_jsonb(array[photo]))
        or (select count(*) from public.post_comments where post_id='${meal}' and body=(question->>'question'))<>1 then
        raise exception 'Question changed the analyzed food revision or duplicated the thread';
      end if;

      update public.jobs set status='finished' where id=job.id;
      job := public.claim_post_job(clock_timestamp(),true);
      if not public.persist_food_photo_question('${meal}',job.id,array[item],later_question,array[photo,later_photo]) then
        raise exception 'The later attachment question was not saved';
      end if;
      if not exists(select 1 from public.jobs where id=job.id and payload->'question_photo_ids'=to_jsonb(array[photo,later_photo])) then
        raise exception 'The later question lost its earlier attachment input';
      end if;
      update public.jobs set status='finished' where id=job.id;
      answer := public.append_post_comment('${meal}','${owner}','The first addition shows soup.');
      job := public.claim_post_job(clock_timestamp(),true);
      reply_items := jsonb_build_array(
        jsonb_build_object('name','Toast','portion_grams',100,'nutrition',jsonb_build_object('calories',100)),
        jsonb_build_object('name','Soup','portion_grams',100,'nutrition',jsonb_build_object('calories',30)));
      update public.jobs set payload=payload||jsonb_build_object('correction_from_sequence',2,
        'correction_pending_ids',to_jsonb(array[answer.id]),'question_photo_ids',to_jsonb(array[photo,later_photo]))
      where id=job.id;
      perform public.persist_correction_question('${meal}',job.id,array[item],answer.id,reply_items,summary,
        '{"question":"How much soup?","short":"Clarification needed","options":[]}');
      if not exists(select 1 from public.jobs where id=job.id and payload->>'needs_input_question'='true'
          and payload->'question_photo_ids'=to_jsonb(array[photo,later_photo])) then
        raise exception 'The follow-up question lost its attachment inputs';
      end if;
      update public.jobs set status='finished' where id=job.id;
      answer := public.append_post_comment('${meal}','${owner}','One small cup of soup.');
      job := public.claim_post_job(clock_timestamp(),true);
      select array_agg(id) into current_items from public.current_post_items where post_id='${meal}';
      if not public.persist_correction('${meal}',job.id,current_items,answer.id,reply_items,summary) then
        raise exception 'Owner reply did not apply after the attachment question';
      end if;
      if not (public.publish_results_card('${meal}',public.results_card_snapshot('${meal}')->>'fingerprint',
          '${owner}/${meal}/cards/'||gen_random_uuid()||'/card.png',1080,job.id)->>'published')::boolean then
        raise exception 'Answered question still held publication';
      end if;
      if not exists(select 1 from public.posts where id='${meal}' and status='ready' and needs_input is null)
        or (select count(*) from public.current_post_items where post_id='${meal}')<>2 then
        raise exception 'Answer did not publish the new food and clear the question';
      end if;
    end $proof$;
  `);
});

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

test('three queued attachments publish in order and leftovers use the committed food revision', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  const stages = Array.from({length: 4}, randomUUID);
  run(`
    ${sql}
    do $proof$
    declare
      source text;
      reservation public.post_photo_attachments;
      initial_job public.jobs;
      active_job public.jobs;
      original_photo uuid;
      added_photos uuid[] := '{}';
      current_food uuid;
      foods uuid[];
      base jsonb;
      revision jsonb;
      summary jsonb := '{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2},"approximations":[],"unavailable":[]}}';
      full_nutrition jsonb := '{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2,"micronutrients":[]}';
    begin
      insert into public.post_media(post_id,storage_path,kind,position)
        values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into original_photo;
      insert into public.jobs(post_id,kind,status,priority) values('${meal}','analyze','queued',100);
      initial_job := public.claim_post_job(clock_timestamp(),true);
      if initial_job.kind is distinct from 'analyze' then raise exception 'Expected initial analysis'; end if;

      foreach source in array array[${stages.map(id => `'${owner}/${id}/0.jpg'`).join(',')}] loop
        insert into storage.objects(bucket_id,name) values('media',source),('media',replace(source,'.jpg','.feed.jpg'));
        insert into public.jobs(kind,priority,run_after,payload)
          values('media_cleanup',200,now()+interval '3 hours',
            jsonb_build_object('owner_id','${owner}','deleted_post_id',split_part(source,'/',2)));
        reservation := public.prepare_post_photo_attachment('${meal}','${owner}',source,cardinality(added_photos)=3);
        insert into storage.objects(bucket_id,name)
          values('media',reservation.target_path),('media',replace(reservation.target_path,'.jpg','.feed.jpg'));
        added_photos := array_append(added_photos,public.complete_post_photo_attachment(reservation.id,'${owner}',400,400));
      end loop;

      if (select count(*) from public.post_media where post_id='${meal}')<>5 then
        raise exception 'Queued photos did not publish before analysis completed';
      end if;
      if (public.claim_post_job(clock_timestamp(),true)).id is not null then
        raise exception 'An attachment ran concurrently with the initial analysis';
      end if;

      revision := jsonb_build_object('name','Toast','portion_text','100 g','portion_grams',100,'nutrition',full_nutrition);
      insert into public.post_items(post_id,name,portion_text,portion_grams,source)
        values('${meal}','Toast','100 g',100,'model') returning id into current_food;
      insert into public.item_nutrition(post_item_id,calories) values(current_food,100);
      update public.posts set analysis_initialized_at=clock_timestamp(),
        removal_analysis_base=jsonb_build_object('food_photo_ids',array[original_photo],'rows',jsonb_build_array(revision)),
        status='ready' where id='${meal}';
      update public.jobs set status='finished' where id=initial_job.id;

      active_job := public.claim_post_job(clock_timestamp(),true);
      if active_job.payload->>'attachment_photo_id' is distinct from added_photos[1]::text then
        raise exception 'Expected the first queued photo to own its failed attempt';
      end if;
      perform public.fail_job(active_job.id,'fixture analysis failure',false);
      if not exists(select 1 from public.post_media where id=added_photos[1] and attachment_analysis_failed) then
        raise exception 'Failed food photo lost its failure flag';
      end if;

      for n in 1..2 loop
        active_job := public.claim_post_job(clock_timestamp(),true);
        if active_job.payload->>'attachment_photo_id' is distinct from added_photos[n+1]::text then
          raise exception 'Food attachments did not claim in upload order';
        end if;
        update public.jobs set payload=payload||jsonb_build_object('correction_from_sequence',n-1,'correction_pending_ids','[]'::jsonb)
          where id=active_job.id;
        foods := array[original_photo]||added_photos[2:n+1];
        revision := revision||jsonb_build_object('supersedes',current_food,'portion_grams',100+n*50,'portion_text',(100+n*50)||' g',
          'nutrition',full_nutrition||jsonb_build_object('calories',100+n*50));
        base := jsonb_build_object('food_photo_ids',foods,'rows',jsonb_build_array(revision));
        if public.persist_food_photo_correction('${meal}',active_job.id,array[current_food],jsonb_build_array(revision),summary,base,'{}','{}')
            is not true then raise exception 'Food correction did not publish'; end if;
        perform public.mark_post_ready('${meal}',active_job.id);
        if (select status from public.posts where id='${meal}') is distinct from 'processing' then
          raise exception 'Meal became ready before the attachment queue drained';
        end if;
        select id into strict current_food from public.current_post_items where post_id='${meal}';
        update public.jobs set status='finished' where id=active_job.id;
      end loop;

      active_job := public.claim_post_job(clock_timestamp(),true);
      if active_job.kind is distinct from 'remainder' or
         active_job.payload->>'attachment_photo_id' is distinct from added_photos[4]::text then
        raise exception 'Leftovers bypassed food corrections';
      end if;
      if public.apply_post_remainder('${meal}',active_job.id,added_photos[4],array[current_food],
          jsonb_build_array(jsonb_build_object('old_id',current_food,'leftovers_snapshot',true,'portion_grams',180,'portion_text','180 g',
            'not_eaten_grams',20,'not_eaten_calories',20,'nutrition',full_nutrition||'{"calories":180}'::jsonb)),summary)
          is not true then raise exception 'Leftovers did not apply to the latest food revision'; end if;
      if public.mark_post_ready('${meal}',active_job.id) is not true then
        raise exception 'Final attachment did not make the meal ready';
      end if;
      update public.jobs set status='finished' where id=active_job.id;
      if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id
                    where i.post_id='${meal}' and i.not_eaten_grams=20 and n.calories=180) then
        raise exception 'The final meal did not include both food additions and the leftovers';
      end if;
    end $proof$;
  `);
});

test('separate workers cannot claim two jobs for the same meal at once',{timeout:15000},async()=>{
  assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','An owned disposable stack is required');
  const owner=randomUUID(),meal=randomUUID(),first=randomUUID(),second=randomUUID();
  const psql='/usr/pgsql-17/bin/psql';
  const args=['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'];
  const query=input=>execFileSync(psql,args,{input,encoding:'utf8',timeout:5000}).trim();
  let worker,closed;
  try{
    query(`begin;
      insert into auth.users(id) values('${owner}');
      insert into public.profiles(id,handle) values('${owner}','worker_${owner.slice(0,8)}');
      insert into public.posts(id,user_id,status) values('${meal}','${owner}','processing');
      insert into public.jobs(id,post_id,kind,priority,created_at,payload) values
        ('${first}','${meal}','analyze',-30000,now(), '{}'),
        ('${second}','${meal}','correct',-30000,now()+interval '1 microsecond','{"attachment_position":1}');
      commit;`);
    worker=spawn(psql,args,{stdio:['pipe','pipe','pipe'],timeout:10000});
    closed=new Promise(resolve=>worker.once('close',resolve));
    const lines=createInterface({input:worker.stdout});
    const claimed=once(lines,'line',{signal:AbortSignal.timeout(4000)});
    worker.stdin.write("begin;select (public.claim_post_job(clock_timestamp(),true)).id;\n");
    assert.equal((await claimed)[0],first);
    const other=query("begin;select (public.claim_post_job(clock_timestamp(),true)).id;rollback;");
    assert.notEqual(other,second,'another connection started the queued attachment before the first claim committed');
    worker.stdin.end('commit;\n');
    assert.equal(await closed,0);
    assert.notEqual(query("begin;select (public.claim_post_job(clock_timestamp(),true)).id;rollback;"),second,
      'another connection started the attachment while the first job was still running');
  }finally{
    if(worker?.exitCode===null){worker.kill();await closed.catch(()=>{});}
    query(`delete from auth.users where id='${owner}';`);
  }
});

for (const providerRecovers of [false, true]) {
  test(providerRecovers
    ? 'an attachment can finish when quota clears a minute before expiry'
    : 'persistent attachment quota expires after an hour and the next photo can finish', () => {
    const {owner, posts, sql} = fixture();
    const meal = posts.processing;
    run(`
      ${sql}
      do $proof$
      declare
        photo uuid;
        next_photo uuid;
        first_job uuid;
        next_job uuid;
        later_photo uuid;
        later_job uuid;
        claimed public.jobs;
        now_at timestamptz := clock_timestamp();
        first_wait timestamptz := now_at - interval '59 minutes';
      begin
        update public.posts set analysis_initialized_at=now_at where id='${meal}';
        insert into public.post_media(post_id,storage_path,kind,position)
          values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into photo;
        insert into public.post_media(post_id,storage_path,kind,position)
          values('${meal}','${owner}/${meal}/1.jpg','photo',1) returning id into next_photo;
        insert into public.jobs(post_id,kind,status,priority,payload,created_at,run_after)
          values('${meal}','correct','queued',-30000,jsonb_build_object(
            'attachment_photo_id',photo,'attachment_position',0),now_at,now_at) returning id into first_job;
        insert into public.jobs(post_id,kind,status,priority,payload,created_at,run_after)
          values('${meal}','correct','queued',-30000,jsonb_build_object(
            'attachment_photo_id',next_photo,'attachment_position',1),now_at+interval '1 microsecond',now_at) returning id into next_job;

        claimed := public.claim_post_job(now_at,true);
        if claimed.id is distinct from first_job then raise exception 'First attachment did not claim'; end if;
        perform public.requeue_rate_limited_job(first_job,now_at+interval '20 seconds','fdc: rate limited');
        if not exists(select 1 from public.jobs where id=first_job and status='queued'
            and payload ? 'attachment_quota_since' and run_after=now_at+interval '20 seconds') then
          raise exception 'First quota deferral did not retain its start and provider retry time';
        end if;

        update public.jobs set payload=payload||jsonb_build_object('attachment_quota_since',first_wait)
          where id=first_job;
        if (public.claim_post_job(now_at+interval '10 seconds',true)).id is not null then
          raise exception 'A later attachment bypassed the provider Retry-After';
        end if;
        claimed := public.claim_post_job(now_at+interval '20 seconds',true);
        if claimed.id is distinct from first_job then raise exception 'First attachment lost its retry'; end if;

        if ${providerRecovers} then
          perform public.mark_post_ready('${meal}',first_job);
          update public.jobs set status='finished' where id=first_job;
          if exists(select 1 from public.post_media where id=photo and attachment_analysis_failed) then
            raise exception 'A recovery before the deadline failed a valid photo';
          end if;
        else
          perform public.requeue_rate_limited_job(first_job,now_at+interval '2 hours','fdc: rate limited');
          if not exists(select 1 from public.jobs where id=first_job and status='queued'
              and run_after=first_wait+interval '60 minutes'
              and (payload->>'attachment_quota_since')::timestamptz=first_wait) then
            raise exception 'Long Retry-After hid the quota deadline or reset its start';
          end if;
        end if;

        claimed := public.claim_post_job(now_at+interval '61 seconds',true);
        if claimed.id is distinct from next_job then raise exception 'Next attachment did not start'; end if;
        if not ${providerRecovers} then
          if not exists(select 1 from public.jobs where id=first_job and status='error' and error='quota_exhausted'
              and payload->>'failure_retriable'='true') then
            raise exception 'Expired quota did not end the job as a retriable failure';
          end if;
          -- A quota blip is retriable: the photo stays pending, not failed, and
          -- stays hidden from followers until a later screen releases it.
          if exists(select 1 from public.post_media where id=photo and attachment_analysis_failed) then
            raise exception 'Expired quota flagged the photo failed';
          end if;
          if public.photo_screen_allows('${meal}',null) then raise exception 'A pending photo was shown to followers'; end if;
          if not exists(select 1 from public.jobs where post_id='${meal}' and kind='recompute' and status='queued'
              and payload->>'reason'='photo_screen' and run_after>clock_timestamp()+interval '4 minutes') then
            raise exception 'No screen was enqueued for the pending photo';
          end if;
        end if;
        perform public.mark_post_ready('${meal}',next_job);
        update public.jobs set status='finished' where id=next_job;
        if not exists(select 1 from public.posts where id='${meal}' and status='ready') then
          raise exception 'Meal did not become ready after the attachment queue drained';
        end if;
        if not ${providerRecovers} then
          -- A photo added after the screen was queued never waits behind it.
          insert into public.post_media(post_id,storage_path,kind,position)
            values('${meal}','${owner}/${meal}/2.jpg','photo',2) returning id into later_photo;
          insert into public.jobs(post_id,kind,status,priority,payload,created_at,run_after)
            values('${meal}','correct','queued',-30000,jsonb_build_object(
              'attachment_photo_id',later_photo,'attachment_position',2),clock_timestamp(),clock_timestamp()) returning id into later_job;
          claimed := public.claim_post_job(clock_timestamp(),true);
          if claimed.id is distinct from later_job then raise exception 'A later photo waited behind the screen-only job'; end if;
          perform public.mark_post_ready('${meal}',later_job);
          update public.jobs set status='finished' where id=later_job;
          -- The enqueued screen runs on its own: claimed after its backoff,
          -- the meal stays ready, and its screen releases the photo.
          if (public.claim_post_job(clock_timestamp()+interval '1 minute',true)).id is not null then
            raise exception 'The screen ran before its backoff'; end if;
          claimed := public.claim_post_job(clock_timestamp()+interval '6 minutes',true);
          if claimed.kind is distinct from 'recompute' or claimed.payload->>'reason' is distinct from 'photo_screen' then
            raise exception 'The screen job did not claim, got %', claimed.payload; end if;
          if not exists(select 1 from public.posts where id='${meal}' and status='ready') then
            raise exception 'Claiming the screen changed the meal status'; end if;
          if not public.record_photo_screen('${meal}',claimed.id,(select jsonb_agg(jsonb_build_object(
              'media_id',media_id,'generation',generation,'sha256',repeat('b',64))) from public.post_photo_screens
              where post_id='${meal}'),'none') then
            raise exception 'The screen job could not record its screen'; end if;
          update public.jobs set status='finished' where id=claimed.id;
          if not public.photo_screen_allows('${meal}',null) then raise exception 'The screen did not release the photo'; end if;
        end if;
      end $proof$;
    `);
  });
}

test('a completed photo batch survives terminal question custody and its owner reply',()=>{
 const {owner,posts,sql}=fixture();
 const meal=posts.processing;
 run(`
   ${sql}
   do $proof$
   declare
     original uuid;
     completed_photo uuid;
     questioned uuid;
     original_item uuid;
     question_job public.jobs;
     answer_job public.jobs;
     reply public.post_comments;
     second_reply public.post_comments;
     progress jsonb;
     initial jsonb;
     final_base jsonb;
     final_rows jsonb;
     original_row jsonb := '{"name":"Rice","portion_grams":1,"nutrition":{"calories":1}}';
     completed_row jsonb := '{"name":"Bread","portion_grams":2,"nutrition":{"calories":2}}';
     answered_row jsonb := '{"name":"Soup","portion_grams":3,"nutrition":{"calories":3}}';
     question jsonb := '{"question":"Which soup?","short":"Clarification needed","options":[]}';
     summary jsonb := '{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":6,"protein_g":0,"carbs_g":0,"fat_g":0},"approximations":[],"unavailable":[]}}';
   begin
     insert into public.post_media(post_id,storage_path,kind,position)
       values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into original;
     insert into public.post_media(post_id,storage_path,kind,position)
       values('${meal}','${owner}/${meal}/1.jpg','photo',1) returning id into completed_photo;
     insert into public.post_media(post_id,storage_path,kind,position)
       values('${meal}','${owner}/${meal}/2.jpg','photo',2) returning id into questioned;
     insert into public.post_items(post_id,name,portion_grams,source)
       values('${meal}','Rice',1,'model') returning id into original_item;
     insert into public.item_nutrition(post_item_id,calories) values(original_item,1);
     initial:=jsonb_build_object('food_photo_ids',array[original],'rows',jsonb_build_array(original_row));
     progress:=jsonb_build_object('food_photo_ids',array[original,completed_photo],
       'rows',jsonb_build_array(original_row,completed_row));
     update public.posts set analysis_initialized_at=clock_timestamp(),removal_analysis_base=initial where id='${meal}';
     insert into public.jobs(post_id,kind,status,priority,payload)
       values('${meal}','correct','queued',-30000,jsonb_build_object('attachment_position',2,
         'attachment_photo_id',questioned,'added_media_id',questioned,'photo_added',true,'correction_from_sequence',0));
     question_job:=public.claim_post_job(clock_timestamp(),true);
     if question_job.post_id is distinct from '${meal}'::uuid then raise exception 'Claimed the wrong attachment'; end if;
     if not public.save_food_photo_checkpoint(question_job.id,question_job.started_at,jsonb_build_object(
       'scope',repeat('a',64),'next',1,'base',progress)) then raise exception 'Completed batch did not checkpoint';end if;
     if not public.persist_food_photo_question('${meal}',question_job.id,array[original_item],question,array[questioned],progress) then
       raise exception 'Attachment question did not persist';
     end if;
     update public.jobs set status='finished' where id=question_job.id;
     if not exists(select 1 from public.posts where id='${meal}' and status='needs_input' and removal_analysis_base=initial)
       or (select count(*) from public.current_post_items where post_id='${meal}')<>1 then
       raise exception 'Question published a partial revision';
     end if;
     if not exists(select 1 from public.jobs where id=question_job.id and payload->'question_food_base'=progress
          and not(payload ? 'food_photo_checkpoint')) then
       raise exception 'Provisional batch lost its question custody on completion';
     end if;

     reply:=public.append_post_comment('${meal}','${owner}','It was vegetable soup.');
     answer_job:=public.claim_post_job(clock_timestamp(),true);
     if answer_job.post_id is distinct from '${meal}'::uuid then raise exception 'Claimed the wrong owner reply'; end if;
     update public.jobs set payload=payload||jsonb_build_object('correction_from_sequence',1,
       'correction_pending_ids',to_jsonb(array[reply.id]),'photo_question_job_id',question_job.id,'photo_question_through',reply.id)
       where id=answer_job.id;
     if not public.persist_food_photo_question('${meal}',answer_job.id,array[original_item],question,array[questioned],progress) then
       raise exception 'Follow-up photo question did not retain the completed batch';
     end if;
     update public.jobs set status='finished' where id=answer_job.id;
     question_job:=answer_job;
     second_reply:=public.append_post_comment('${meal}','${owner}','A small bowl of vegetable soup.');
     answer_job:=public.claim_post_job(clock_timestamp(),true);
     update public.jobs set payload=payload||jsonb_build_object('correction_from_sequence',2,
       'correction_pending_ids',to_jsonb(array[second_reply.id]),'photo_question_job_id',question_job.id,'photo_question_through',second_reply.id)
       where id=answer_job.id;
     final_rows:=progress->'rows'||jsonb_build_array(answered_row);
     final_base:=jsonb_build_object('food_photo_ids',array[original,completed_photo,questioned],
       'rows',final_rows,'photo_answer_ids',array[reply.id,second_reply.id]);
     if not public.persist_food_photo_correction('${meal}',answer_job.id,array[original_item],final_rows,summary,final_base,array[reply.id,second_reply.id],'{}') then
       raise exception 'Photo answer did not publish all batches';
     end if;
     perform public.mark_post_ready('${meal}',answer_job.id);
     if not exists(select 1 from public.posts where id='${meal}' and status='ready' and needs_input is null and removal_analysis_base=final_base)
       or (select sum(n.calories) from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id
         where i.post_id='${meal}') is distinct from 6::numeric then
       raise exception 'Final meal lost original, completed, or answered food';
     end if;
   end $proof$;
 `);
});

test('the attachment photo fence fails closed without a job or an attachment cutoff', () => {
  const {posts, sql} = fixture();
  const meal = posts.processing;
  const out = run(`
    ${sql}
    with jobs as (
      insert into public.jobs(post_id,kind,status,priority,payload) values
        ('${meal}','correct','running',100,jsonb_build_object('attachment_position',1)),
        ('${meal}','correct','running',100,jsonb_build_object('attachment_position',1,'photo_cutoff_at','2026-12-13T10:00:00Z')),
        ('${meal}','correct','running',100,'{}'::jsonb)
      returning id,payload)
    select string_agg(format('%s:%s:%s',
      case when payload ? 'photo_cutoff_at' then 'cut' when payload ? 'attachment_position' then 'nocut' else 'old' end,
      public.photo_in_attachment_job(id,'2026-12-13T09:00:00Z'),
      public.photo_in_attachment_job(id,'2026-12-13T11:00:00Z')),',' order by payload::text)
    from jobs
    union all select public.photo_in_attachment_job('${'0'.repeat(8)}-0000-4000-8000-000000000000',now())::text
    union all select public.photo_in_attachment_job('${'0'.repeat(8)}-0000-4000-8000-000000000000',null)::text;
  `);
  const [jobs, missing, undated] = out.trim().split('\n').map(line => line.trim()).filter(Boolean).slice(-3);
  assert.deepEqual(jobs.split(',').sort(), ['cut:true:false', 'nocut:false:false', 'old:true:true']);
  assert.equal(missing, 'false', 'a missing job sees no dated photo');
  assert.equal(undated, 'true', 'an undated photo is always in scope');
});

// A meal whose latest applied correction asked about photo 1, with photo 2 attached after it.
const photoQuestionSetup = (owner, meal, attachmentStatus) => `
  insert into public.post_media(id,post_id,storage_path,kind,position) values
    ('${meal.slice(0, 24)}000000000001','${meal}','${owner}/${meal}/0.jpg','photo',0),
    ('${meal.slice(0, 24)}000000000002','${meal}','${owner}/${meal}/1.jpg','photo',1);
  insert into public.jobs(post_id,kind,status,priority,payload,created_at,finished_at) values
    ('${meal}','correct','finished',100,jsonb_build_object('correction_applied',true,'correction_sequence',1,
      'needs_input_question',true,'question_photo_ids',jsonb_build_array('${meal.slice(0, 24)}000000000001'),
      'correction_pending_ids','[]'::jsonb),now()-interval '2 minutes',now()-interval '2 minutes');
  insert into public.jobs(post_id,kind,status,priority,payload,created_at) values
    ('${meal}','correct','${attachmentStatus}',100,jsonb_build_object('attachment_photo_id','${meal.slice(0, 24)}000000000002',
      'attachment_position',1,'added_media_id','${meal.slice(0, 24)}000000000002','photo_added',true),now()-interval '1 minute');
  select public.append_post_comment('${meal}','${owner}','yes, that is the same bowl');
`;

test('a reply to an open photo question gets its own job, claimed ahead of a queued attachment', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    ${photoQuestionSetup(owner, meal, 'queued')}
    do $proof$
    declare job public.jobs;
    begin
      if not public.photo_question_open('${meal}') then raise exception 'Expected an open photo question'; end if;
      if not exists(select 1 from public.jobs where post_id='${meal}' and kind='correct' and status='queued'
        and not(payload ? 'attachment_position')) then raise exception 'Reply job missing beside the queued attachment'; end if;
      update public.jobs set status='finished' where status='queued' and post_id is distinct from '${meal}';
      job := public.claim_post_job(clock_timestamp(),true);
      if job.post_id is distinct from '${meal}'::uuid or job.payload ? 'attachment_position' then
        raise exception 'Expected the reply job first, got %', job.payload; end if;
    end $proof$;
  `);
});

test('a reply that arrives while an attachment runs still gets its own job', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    ${photoQuestionSetup(owner, meal, 'running')}
    do $proof$ begin
      if not exists(select 1 from public.jobs where post_id='${meal}' and kind='correct' and status='queued'
        and not(payload ? 'attachment_position')) then raise exception 'Reply job missing beside the running attachment'; end if;
    end $proof$;
  `);
});

test('only a non-retriable failure flags an attachment photo failed', () => {
  const {owner, posts, sql} = fixture();
  const meal = posts.processing;
  run(`
    ${sql}
    do $proof$
    declare photo uuid; job uuid; retried uuid; claimed public.jobs; now_at timestamptz := clock_timestamp();
    begin
      update public.posts set analysis_initialized_at=now_at where id='${meal}';
      update public.jobs set status='finished' where status='queued';
      insert into public.post_media(post_id,storage_path,kind,position)
        values('${meal}','${owner}/${meal}/0.jpg','photo',0) returning id into photo;
      -- A retriable failure that used its last attempt (timeouts, 5xx, 429).
      insert into public.jobs(post_id,kind,status,priority,payload,created_at,run_after,attempts)
        values('${meal}','correct','queued',-30000,jsonb_build_object('attachment_photo_id',photo,'attachment_position',0),now_at,now_at,2)
        returning id into retried;
      claimed := public.claim_post_job(now_at,true);
      if claimed.id is distinct from retried then raise exception 'Retriable attachment did not claim'; end if;
      perform public.fail_job(retried,'meta: provider timed out',true);
      if not exists(select 1 from public.jobs where id=retried and status='error' and payload->>'failure_retriable'='true') then
        raise exception 'Out-of-retries failure did not end as retriable'; end if;
      if exists(select 1 from public.post_media where id=photo and attachment_analysis_failed) then
        raise exception 'A retriable failure flagged the photo'; end if;
      -- The same photo's next attempt fails for good.
      insert into public.jobs(post_id,kind,status,priority,payload,created_at,run_after)
        values('${meal}','correct','queued',-30000,jsonb_build_object('attachment_photo_id',photo,'attachment_position',0),now_at,now_at)
        returning id into job;
      claimed := public.claim_post_job(now_at+interval '1 second',true);
      if claimed.id is distinct from job then raise exception 'Second attachment did not claim'; end if;
      perform public.fail_job(job,'Unrecoverable photo',false);
      if not exists(select 1 from public.post_media where id=photo and attachment_analysis_failed) then
        raise exception 'A non-retriable failure did not flag the photo'; end if;
    end $proof$;
  `);
});

test('a meal with a running job is skipped once, and later work on another meal is claimed', () => {
  const {posts, sql} = fixture();
  const busy = posts.processing, other = posts.everyone;
  run(`
    ${sql}
    do $proof$
    declare job public.jobs; n int;
    begin
      update public.jobs set status='finished' where status='queued';
      insert into public.jobs(post_id,kind,status,priority,started_at) values('${busy}','analyze','running',0,clock_timestamp());
      for n in 1..5 loop
        insert into public.jobs(post_id,kind,status,priority,payload)
          values('${busy}','correct','queued',0,jsonb_build_object('attachment_position',n));
      end loop;
      insert into public.jobs(post_id,kind,status,priority) values('${other}','test_noop','queued',100);
      job := public.claim_post_job(clock_timestamp(),true);
      if job.post_id is distinct from '${other}'::uuid then raise exception 'Expected the other meal, got %', job.post_id; end if;
      if (select count(*) from public.jobs where post_id='${busy}' and status='queued') <> 5 then
        raise exception 'Queued attachments behind the running job changed'; end if;
      if (public.claim_post_job(clock_timestamp(),true)).id is not null then raise exception 'A blocked meal job was claimed'; end if;
    end $proof$;
  `);
});
