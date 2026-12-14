import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {check,fixture,run} from './sharing-helpers.mjs';
import {screenRecoverySql} from '../../scripts/lib/r2-screen-recovery.mjs';

test('historical recovery removes only the frozen pending generation and preserves protection on changed photos',()=>{
 const {owner,posts,sql}=fixture(),post=posts.everyone;
 const photos=['restore','stale','held'].map((name,index)=>({
  name,media_id:randomUUID(),post_id:post,generation:randomUUID(),storage_path:owner+'/'+post+'/'+index+'.jpg',
  sha256:'a'.repeat(64),bytes:100,
 }));
 const [restore,stale,held]=photos;
 run(sql+`update public.posts set created_at='2026-01-01T00:00:00Z' where id='${post}';
 insert into public.jobs(post_id,kind,status,finished_at)values('${post}','analyze','finished','2026-01-01T00:00:00Z');
 insert into public.post_media(id,post_id,kind,storage_path)values
 ${photos.map(p=>`('${p.media_id}','${post}','photo','${p.storage_path}')`).join(',')};
 insert into public.media_r2_copy(path,bytes,sha256)values
 ${photos.map(p=>`('${p.storage_path}',${p.bytes},'${p.sha256}')`).join(',')};
 update public.post_photo_screens set generation='${restore.generation}' where media_id='${restore.media_id}';
 update public.post_photo_screens set generation='${held.generation}',verdict='violence',source_sha256='${held.sha256}',decided_at=now() where media_id='${held.media_id}';
 `+screenRecoverySql(photos,true)
 +check(`not exists(select 1 from public.post_photo_screens where media_id='${restore.media_id}')`,'Expected historical screen row remains')
 +check(`exists(select 1 from public.post_photo_screens where media_id='${stale.media_id}' and verdict='pending')`,'Changed generation was removed')
 +check(`exists(select 1 from public.post_photo_screens where media_id='${held.media_id}' and verdict='violence')`,'Existing hold was removed')
 +check(`(select count(*) from public.post_media where post_id='${post}')=3`,'Media rows changed'));
});


for (const [name,change,apply=true] of [
 ['queued job',(_row,post)=>`insert into public.jobs(post_id,kind,status) values ('${post}','correct','queued');`],
 ['running job',(_row,post)=>`insert into public.jobs(post_id,kind,status) values ('${post}','correct','running');`],
 ['late attachment',(row,post,owner)=>`insert into public.post_photo_attachments(post_id,user_id,stage_path,target_path,position,not_eaten,media_id)
   values('${post}','${owner}','${owner}/${randomUUID()}/0.jpg','${row.storage_path}',0,false,'${row.media_id}');`],
 ['human decision',(row,post,owner)=>`insert into public.photo_screen_decisions(actor_id,post_id,media_id,generation,source_sha256,action,verdict,inspection_id)
   values('${owner}','${post}','${row.media_id}','${row.generation}','${row.sha256}','remove','violence','${randomUUID()}');`],
 ['post created after cutoff',(_row,post)=>`update public.posts set created_at='2026-12-14T00:00:00Z' where id='${post}';`],
 ['certificate digest mismatch',row=>`update public.media_r2_copy set sha256='${'b'.repeat(64)}' where path='${row.storage_path}';`],
 ['certificate size mismatch',row=>`update public.media_r2_copy set bytes=101 where path='${row.storage_path}';`],
 ['dry run',()=>'',false],
]){
 test(`historical recovery leaves screening unchanged for ${name}`,()=>{
  const {owner,posts,sql}=fixture(),post=posts.everyone;
  const row={media_id:randomUUID(),post_id:post,generation:randomUUID(),storage_path:owner+'/'+post+'/0.jpg',sha256:'a'.repeat(64),bytes:100};
  const result=screenRecoverySql([row],apply);
  const body=`update public.posts set created_at='2026-01-01T00:00:00Z' where id='${post}';
    insert into public.jobs(post_id,kind,status,finished_at) values('${post}','analyze','finished','2026-01-01T00:00:00Z');
    insert into public.post_media(id,post_id,kind,storage_path) values('${row.media_id}','${post}','photo','${row.storage_path}');
    insert into public.media_r2_copy(path,bytes,sha256) values('${row.storage_path}',100,'${row.sha256}');
    update public.post_photo_screens set generation='${row.generation}' where media_id='${row.media_id}';`;
  run(sql+body+change(row,post,owner)+result
   +check(`exists(select 1 from public.post_photo_screens where media_id='${row.media_id}' and generation='${row.generation}' and verdict='pending')`,'Pending screen was deleted'));
 });
}
