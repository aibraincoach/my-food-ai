import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {connection} from './sharing-helpers.mjs';
import {foodForPhoto,photoCheckpointHarness} from '../fixtures/photo-checkpoint-harness.mjs';

const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
const json=value=>literal(JSON.stringify(value))+'::jsonb';
function sql(query){
  assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
  return execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{
    input:"set statement_timeout='20s';\n"+query,encoding:'utf8',timeout:25_000,
  }).trim();
}

test('100 attached photos settle at ready using database checkpoints across worker deadlines',{timeout:180_000},async()=>{
  const owner=randomUUID(),meal=randomUUID(),jobId=randomUUID();
  const photos=Array.from({length:100},()=>randomUUID()).sort();
  const initial={food_photo_ids:photos.slice(0,8),rows:photos.slice(0,8).map(foodForPhoto)};
  const added=photos.at(-1);
  const payload={attachment_photo_id:added,attachment_position:99,photo_added:true,added_media_id:added,correction_from_sequence:0,correction_pending_ids:[]};
  const summary={code:'mealSummary',values:{kind:'consumed',totals:{calories:100,protein_g:0,carbs_g:0,fat_g:0},approximations:[],unavailable:[]}};
  let latestClaim,firstClaim,writes=0,retries=0;
  try{
    assert.equal(sql(`select has_function_privilege('service_role','public.save_food_photo_checkpoint(uuid,timestamptz,jsonb)','execute')
      and not has_function_privilege('authenticated','public.save_food_photo_checkpoint(uuid,timestamptz,jsonb)','execute');`),'t');
    sql(`begin;
      insert into auth.users(id) values('${owner}');
      insert into public.profiles(id,handle) values('${owner}','checkpoint_${owner.slice(0,8)}');
      insert into public.posts(id,user_id,caption,status,analysis_initialized_at,removal_analysis_base)
        values('${meal}','${owner}','Photo checkpoint test','processing',now(),${json(initial)});
      insert into public.post_media(id,post_id,storage_path,kind,position,attachment_added_at)
        select id,'${meal}','${owner}/${meal}/'||ordinality||'.jpg','photo',ordinality-1,now()-interval '1 second'
        from unnest(array[${photos.map(literal).join(',')}]::uuid[]) with ordinality m(id,ordinality);
      insert into public.jobs(id,post_id,kind,priority,status,payload)
        values('${jobId}','${meal}','correct',-30000,'queued',${json(payload)});
      commit;`);
    const db={async rpc(name,args){
      assert.equal(name,'save_food_photo_checkpoint');
      assert.equal(args.p_job_id,jobId);
      if(firstClaim.started_at!==latestClaim.started_at){
        assert.equal(sql(`select public.save_food_photo_checkpoint('${jobId}',${literal(firstClaim.started_at)},${json(args.p_checkpoint)});`),'f',
          'A superseded attempt cannot overwrite a later claim');
      }
      const result=sql(`select public.save_food_photo_checkpoint('${jobId}',${literal(args.p_started_at)},${json(args.p_checkpoint)});`);
      writes++;
      const partial=JSON.parse(sql(`select jsonb_build_object('status',status,'count',jsonb_array_length(removal_analysis_base->'food_photo_ids'))
        from public.posts where id='${meal}';`));
      assert.deepEqual(partial,{status:'processing',count:8},'Provisional results are private to the running job');
      return {data:result==='t',error:null};
    }};
    const base=await photoCheckpointHarness(photos,initial).run(db,meal,
      attempt=>{
        latestClaim=JSON.parse(sql(`select to_jsonb(public.claim_post_job(clock_timestamp()+interval '${attempt*120} seconds',true));`));
        assert.equal(latestClaim.id,jobId);
        firstClaim??=latestClaim;
        return latestClaim;
      },
      (job,error)=>{
        retries++;
        sql(`select public.fail_job('${job.id}',${literal(error.message)},true);`);
        const deferred=JSON.parse(sql(`select to_jsonb(j) from public.jobs j where j.id='${job.id}';`));
        assert.equal(deferred.status,'queued');
        assert.ok(deferred.payload.food_photo_checkpoint.next>0);
      });
    assert.equal(writes,12);
    assert.ok(retries>0);
    assert.equal(sql(`select public.persist_food_photo_correction('${meal}','${jobId}','{}',${json(base.rows)},${json(summary)},${json(base)},'{}','{}');`),'t');
    assert.equal(sql(`select public.mark_post_ready('${meal}','${jobId}');`),'t');
    sql(`update public.jobs set status='finished' where id='${jobId}';`);
    assert.deepEqual(JSON.parse(sql(`select jsonb_build_object(
      'status',p.status,'photos',jsonb_array_length(p.removal_analysis_base->'food_photo_ids'),
      'kcal',(select sum(n.calories) from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),
      'provisional',j.payload ? 'food_photo_checkpoint')
      from public.posts p join public.jobs j on j.id='${jobId}' where p.id='${meal}';`)),
    {status:'ready',photos:100,kcal:100,provisional:false});
  }finally{
    sql(`delete from public.posts where id='${meal}';delete from public.profiles where id='${owner}';delete from auth.users where id='${owner}';`);
  }
});
