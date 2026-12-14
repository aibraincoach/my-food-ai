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
