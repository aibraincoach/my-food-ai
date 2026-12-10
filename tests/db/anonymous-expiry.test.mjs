import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {run,check} from './sharing-helpers.mjs';
const guest=(id,age)=>`insert into auth.users(id,is_anonymous,created_at)values('${id}',true,now()-interval '${age} days');`;
test('expiry counts first and deletes only old unjoined identities and their meal rows',()=>{
 const old=randomUUID(),recent=randomUUID(),converted=randomUUID(),post=randomUUID();
 run(guest(old,8)+guest(recent,1)+guest(converted,8)+
 `update auth.users set is_anonymous=false,email_confirmed_at=now() where id='${converted}';
 insert into public.posts(id,user_id)values('${post}','${old}');
 select set_config('test.expiry',public.purge_expired_anonymous_users()::text,true);`+
 check(`(current_setting('test.expiry')::jsonb->>'eligibleBefore')::int=1 and (current_setting('test.expiry')::jsonb->>'deletedUsers')::int=1 and (current_setting('test.expiry')::jsonb->>'deletedPosts')::int=1`,'Counted expiry result incorrect')+
 check(`not exists(select 1 from auth.users where id='${old}') and not exists(select 1 from public.posts where id='${post}')`,'Expired account retained')+
 check(`(select count(*) from auth.users where id in('${recent}','${converted}'))=2`,'Recent or joined account removed'));
});
test('expiry queues owned meal, staged and avatar cleanup before account cascade; upload grace retained',()=>{
 const id=randomUUID(),post=randomUUID(),stage=randomUUID(),avatar=randomUUID(),foreign=randomUUID(),otherBucketPost=randomUUID();
 run(guest(id,8)+`insert into public.posts(id,user_id)values('${post}','${id}');
 insert into storage.buckets(id,name)values('media','media'),('other','other')on conflict do nothing;
 insert into storage.objects(bucket_id,name)values('media','${id}/${post}/0.jpg'),('media','${id}/${stage}/shot.jpg'),('media','${id}/avatar/${avatar}/96.webp'),('media','${foreign}/${post}/keep.jpg');
 insert into storage.objects(bucket_id,name)values('other','${id}/${otherBucketPost}/keep.jpg');
 select public.purge_expired_anonymous_users();`+
 check(`(select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${id}')=3`,'Owned cleanup prefixes missing')+
 check(`not exists(select 1 from public.jobs where payload->>'owner_id'='${id}' and run_after<now()+interval '3 hours')`,'Outstanding signed upload grace lost')+
 check(`exists(select 1 from public.jobs where payload->>'owner_id'='${id}' and payload->>'deleted_post_id'='${post}' and payload->'paths' @> '["${id}/${post}/0.jpg"]'::jsonb)`,'Known paths lost before deletion')+
 check(`not exists(select 1 from public.jobs where payload->>'owner_id'='${foreign}')`,'Unrelated media queued'));
});
test('expiry is service-only and repeat runs do not duplicate cleanup jobs',()=>{
 const id=randomUUID(),post=randomUUID();
 run(guest(id,8)+`insert into public.posts(id,user_id)values('${post}','${id}');
 select public.purge_expired_anonymous_users();select public.purge_expired_anonymous_users();`+
 check(`(select count(*) from public.jobs where payload->>'owner_id'='${id}')=1`,'Repeated expiry duplicated work')+
 check(`not has_function_privilege('authenticated','public.purge_expired_anonymous_users()','execute') and not has_function_privilege('anon','public.count_expired_anonymous_users()','execute')`,'Client expiry access open'));
});

test('expiry deliberately removes an orphaned anonymous Auth identity with no profile',()=>{
 const id=randomUUID();run(guest(id,8)+`delete from public.profiles where id='${id}';select public.purge_expired_anonymous_users();`+
 check(`not exists(select 1 from auth.users where id='${id}')`,'Orphan guest retained'));
});
