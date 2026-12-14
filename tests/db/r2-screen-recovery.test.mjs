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
