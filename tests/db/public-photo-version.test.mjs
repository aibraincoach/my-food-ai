// Projection fixtures explicitly use SQL-only safe/dummy-digest photos; byte-serving and pending/flagged controls live in screening tests.
import test from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {effectiveFunctions} from '../fixtures/sql-functions.mjs';
import {run,check,anon,actor,fixture} from './sharing-helpers.mjs';
const functions=[...effectiveFunctions(new URL('../../supabase/migrations',import.meta.url).pathname).values()].filter(row=>['read_public_meals','read_social_cards'].includes(row.name));
test('0111 native readback keeps exact current producer bodies and role boundaries',()=>{
 let sql='';for(const row of functions){const hash=createHash('md5').update(row.body).digest('hex');sql+=check(`(select md5(prosrc) from pg_proc where oid='public.${row.key}'::regprocedure)='${hash}'`,'Producer body mismatch');}
 sql+=check(`not has_function_privilege('anon','public.read_social_cards(uuid,timestamptz,uuid,integer,text)','execute') and has_function_privilege('authenticated','public.read_social_cards(uuid,timestamptz,uuid,integer,text)','execute')`,'Social ACL changed');
 sql+=check(`has_function_privilege('anon','public.read_public_meals(uuid[])','execute') and has_function_privilege('authenticated','public.read_public_meals(uuid[])','execute')`,'Public ACL changed');run(sql);
});
test('native public and authenticated SQL projections emit the exact v2 URL and retain privacy predicates',()=>{
 const f=fixture(),media=randomUUID(),secret='0123456789abcdef0123456789abcdef',expected=`/p/${media}_${secret}_v2_1080.webp`;
 let sql=f.sql+`insert into public.post_media(id,post_id,storage_path,kind,photo_secret)values('${media}','${f.posts.everyone}','${f.owner}/${f.posts.everyone}/0.jpg','photo','${secret}');update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where media_id in(select id from public.post_media where storage_path='${f.owner}/${f.posts.everyone}/0.jpg');`;
 sql+=anon+check(`(select card->'photos'->0->>'url' from public.read_public_meals(array['${f.posts.everyone}'::uuid])card)='${expected}'`,'Wrong public v2 URL')+check(`not exists(select 1 from public.read_public_meals(array['${f.posts.only_me}'::uuid,'${f.posts.followers}'::uuid,'${f.posts.deleted}'::uuid]))`,'Private meal projected')+'reset role;';
 sql+=actor(f.follower)+check(`(select card->'photos'->0->>'url' from public.read_social_cards('${f.posts.everyone}')card)='${expected}'`,'Wrong social v2 URL')+'reset role;';
 sql+=`update public.posts set visibility='only_me' where id='${f.posts.everyone}';`+anon+check(`not exists(select 1 from public.read_public_meals(array['${f.posts.everyone}'::uuid]))`,'Hidden meal remains public');run(sql);
});
