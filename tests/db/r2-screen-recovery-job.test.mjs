import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {actor,check,fixture,run} from './sharing-helpers.mjs';

test('a claimed screen recovery records only the approved photo without changing meal status',()=>{
 const {owner,posts,sql}=fixture(),post=posts.everyone;
 const media=randomUUID(),other=randomUUID(),job=randomUUID(),previous=randomUUID(),sha='a'.repeat(64),path=`${owner}/${post}/0.jpg`;
 const expected=id=>`jsonb_build_array(jsonb_build_object('media_id','${id}','generation',(select generation from public.post_photo_screens where media_id='${id}'),'sha256','${sha}'))`;
 run(sql+`insert into public.jobs(id,post_id,kind,status) values ('${previous}','${post}','analyze','finished');
  update public.posts set active_job_id='${previous}' where id='${post}';
  insert into public.post_media(id,post_id,kind,storage_path,position) values
  ('${media}','${post}','photo','${path}',0),
  ('${other}','${post}','photo','${owner}/${post}/1.jpg',1);
  insert into public.media_r2_copy(path,bytes,sha256) values ('${path}',100,'${sha}');
  insert into public.jobs(id,post_id,kind,status,priority,payload) values
    ('${job}','${post}','screen_recovery','queued',1,jsonb_build_object('photos',${expected(media)}));
  select public.claim_owned_job(4);`
  +check(`(select status='running' from public.jobs where id='${job}')`,'Recovery job was not claimed')
  +check(`not public.record_photo_screen('${post}','${job}',${expected(other)},'none')`,'Unapproved photo was screened')
  +check(`public.record_photo_screen('${post}','${job}',${expected(media)},'none')`,'Approved photo was refused')
  +check(`(select verdict='none' and source_sha256='${sha}' from public.post_photo_screens where media_id='${media}')`,'Certified state was not recorded')
  +check(`(select verdict='pending' from public.post_photo_screens where media_id='${other}')`,'Unapproved row changed')
  +`select public.fail_job('${job}','fixture terminal provider refusal',false);`
  +check(`(select status='error' from public.jobs where id='${job}')`,'Recovery job error was not recorded')
  +check(`(select status='ready' and active_job_id='${previous}' from public.posts where id='${post}')`,'Screen recovery changed meal state'));
});


test('a deleted meal refuses recovery and restoring it preserves the pending screen',()=>{
 const {owner,posts,sql}=fixture(),post=posts.deleted,media=randomUUID(),job=randomUUID(),path=`${owner}/${post}/0.jpg`,sha='a'.repeat(64);
 const expected=`jsonb_build_array(jsonb_build_object('media_id','${media}','generation',(select generation from public.post_photo_screens where media_id='${media}'),'sha256','${sha}'))`;
 run(sql+`insert into public.post_media(id,post_id,kind,storage_path) values('${media}','${post}','photo','${path}');
  insert into public.media_r2_copy(path,bytes,sha256) values('${path}',100,'${sha}');
  insert into public.jobs(id,post_id,kind,status,payload) values
    ('${job}','${post}','screen_recovery','running',jsonb_build_object('photos',${expected}));`
  +check(`not public.record_photo_screen('${post}','${job}',${expected},'none')`,'Deleted photo was screened')
  +actor(owner)
  +check(`public.restore_post('${post}')`,'Owner could not restore test meal')
  +'reset role;'
  +check(`not public.photo_screen_allows('${post}',null)`,'Restore released a pending photo')
  +check(`(select verdict='pending' from public.post_photo_screens where media_id='${media}')`,'Restore changed screen verdict'));
});


for(const [name,change] of [
 ['queued job',s=>`insert into public.jobs(post_id,kind,status)values('${s.post}','correct','queued');`],
 ['running job',s=>`insert into public.jobs(post_id,kind,status)values('${s.post}','correct','running');`],
 ['human decision',s=>`insert into public.photo_screen_decisions(actor_id,post_id,media_id,generation,source_sha256,action,verdict,inspection_id)
   values('${s.owner}','${s.post}','${s.media}','${s.generation}','${s.sha}','remove','violence','${randomUUID()}');`],
 ['different certificate digest',s=>`update public.media_r2_copy set sha256='${'b'.repeat(64)}' where path='${s.path}';`],
 ['non-pending screen',s=>`update public.post_photo_screens set verdict='unknown',decided_at=now(),source_sha256='${s.sha}' where media_id='${s.media}';`],
]){
 test(`screen recovery refuses ${name} and preserves the entire screening row`,()=>{
  const {owner,posts,sql}=fixture(),post=posts.everyone,media=randomUUID(),job=randomUUID(),generation=randomUUID(),sha='a'.repeat(64),path=`${owner}/${post}/0.jpg`;
  const expected=JSON.stringify([{media_id:media,generation,sha256:sha}]);
  const screeningRow=`(select to_jsonb(s)::text from public.post_photo_screens s where s.media_id='${media}')`;
  run(sql+`insert into public.post_media(id,post_id,kind,storage_path)values('${media}','${post}','photo','${path}');
    insert into public.media_r2_copy(path,bytes,sha256)values('${path}',100,'${sha}');
    update public.post_photo_screens set generation='${generation}' where media_id='${media}';
    insert into public.jobs(id,post_id,kind,status,payload) values
      ('${job}','${post}','screen_recovery','running',jsonb_build_object('photos','${expected}'::jsonb));`
   +change({owner,post,media,generation,sha,path})
   +`select set_config('tests.before_screen',${screeningRow},true);`
   +check(`not public.record_photo_screen('${post}','${job}','${expected}'::jsonb,'none')`,'Invalid repair was accepted')
   +check(`${screeningRow}=current_setting('tests.before_screen')`,'Refusal modified screening'));
 });
}

test('normal claimed analysis continues to screen without a recovery manifest or R2 certificate',()=>{
 const {owner,posts,sql}=fixture(),post=posts.everyone,media=randomUUID(),job=randomUUID(),sha='a'.repeat(64);
 const expected=`jsonb_build_array(jsonb_build_object('media_id','${media}','generation',(select generation from public.post_photo_screens where media_id='${media}'),'sha256','${sha}'))`;
 run(sql+`insert into public.post_media(id,post_id,kind,storage_path)values('${media}','${post}','photo','${owner}/${post}/0.jpg');
  insert into public.jobs(id,post_id,kind,status,priority)values('${job}','${post}','analyze','queued',1);
  select public.claim_owned_job(4);`
  +check(`(select active_job_id='${job}' and status='processing' from public.posts where id='${post}')`,'Normal analysis did not claim the meal')
  +check(`public.record_photo_screen('${post}','${job}',${expected},'none')`,'Normal screening was refused')
  +check(`(select verdict='none' and source_sha256='${sha}' from public.post_photo_screens where media_id='${media}')`,'Normal screening evidence changed')
  +check(`public.photo_screen_allows('${post}',null)`,'Normal clear photo still has a screening hold'));
});
