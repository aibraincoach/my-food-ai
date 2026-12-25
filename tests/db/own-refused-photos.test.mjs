// #2019: the owner, and only the owner, learns which of their photos others aren't shown. Run only in an owned loopback stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {run,check,actor} from './sharing-helpers.mjs';
function people(){const [a,b]=[randomUUID(),randomUUID()];return {a,b,sql:[a,b].map(id=>`insert into auth.users(id)values('${id}');insert into public.profiles(id,handle)values('${id}','rp_${id.slice(0,8)}') on conflict(id) do update set handle=excluded.handle;`).join('')};}
const meal=(owner,verdict,{status='ready',visibility='everyone',released=false,deleted=false}={})=>{const id=randomUUID(),media=randomUUID();
 return {id,media,sql:`insert into public.posts(id,user_id,caption,status,visibility,eaten_at,deleted_at)values('${id}','${owner}','x','${status}','${visibility}',now(),${deleted?'now()':'null'});insert into public.post_media(id,post_id,kind,storage_path,position,width,height)values('${media}','${id}','photo','${owner}/${media}.jpg',0,8,6);
insert into public.post_photo_screens(media_id,post_id)values('${media}','${id}')on conflict(media_id)do nothing;update public.post_photo_screens set verdict='${verdict}',released=${released},source_sha256=${verdict==='pending'?'null':"repeat('a',64)"} where media_id='${media}';`};};
const told=(who,meals,want)=>actor(who)+check(`(select coalesce(string_agg(media_id::text,',' order by media_id),'') from public.own_refused_photos(array[${meals.map(m=>`'${m.id}'`)}]::uuid[]))='${want.map(m=>m.media).sort()}'`,'Wrong photos')+'reset role;';
test('a refused photo, or one without an answer, is named to its owner; nothing else is, and nobody else hears of it',()=>{
 const p=people(),yes=['nudity','unknown','violence'].map(verdict=>meal(p.a,verdict)).concat(meal(p.a,'nudity',{status:'failed'}),meal(p.a,'nudity',{visibility:'followers'}),meal(p.a,'nudity',{status:'processing'}),meal(p.a,'nudity',{status:'queued'}));
 const no=[meal(p.a,'none'),meal(p.a,'pending'),meal(p.a,'nudity',{released:true}),meal(p.a,'unknown',{status:'processing'}),meal(p.a,'unknown',{status:'queued'}),meal(p.a,'nudity',{visibility:'only_me'}),meal(p.a,'nudity',{deleted:true})],all=[...yes,...no];
 run(p.sql+all.map(m=>m.sql).join('')+told(p.a,all,yes)+told(p.b,all,[])+told(p.a,yes.slice(0,1),yes.slice(0,1)));
});
test('signed out, it cannot be asked',()=>{for(const role of ['anon','service_role'])assert.throws(()=>run(`set local role ${role};select public.own_refused_photos('{}');`),/permission denied/);});
