// #2018: approving a follow request and following back. Run only in an owned loopback stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {spawn} from 'node:child_process';import {readFileSync} from 'node:fs';
import {run,runCommitted,check,actor,connection} from './sharing-helpers.mjs';
function people(){
 const a=randomUUID(),b=randomUUID(),name=id=>'fb_'+id.slice(0,8),meal=randomUUID();
 return {a,b,A:name(a),B:name(b),meal,sql:`insert into auth.users(id)values('${a}'),('${b}');insert into public.profiles(id,handle)values('${a}','${name(a)}'),('${b}','${name(b)}') on conflict(id) do update set handle=excluded.handle;
insert into public.posts(id,user_id,caption,status,visibility,eaten_at)values('${meal}','${a}','x','ready','followers',now());`};
}
const as=(who,sql)=>actor(who)+sql+'reset role;';
const asks=(p,from=p.a,to=p.B)=>as(from,`select public.request_social_follow('${to}');`);
const says=(fn,want)=>check(`${fn}='${want}'`,`${fn.replace(/'/g,'')} was not ${want}`);
const approve=(p,back)=>`public.approve_follow('${p.A}'${back===undefined?'':`,'${back}'`})`;
const state=(from,to,want)=>check(want===null?`not exists(select 1 from public.follows where follower_id='${from}' and followee_id='${to}')`:`(select status from public.follows where follower_id='${from}' and followee_id='${to}')='${want}'`,`Follow is not ${want}`);
const sees=(p,yes)=>as(p.b,check(`${yes?'':'not '}exists(select 1 from public.read_social_cards('${p.meal}'::uuid) c(card) where c.card->>'id'='${p.meal}')`,'Meal visibility'));

test('approve and follow back: both follow at once, and a followers-only meal is visible; approve alone gives neither',()=>{
 let p=people();run(p.sql+asks(p)+sees(p,false)+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+state(p.a,p.b,'accepted')+state(p.b,p.a,'accepted')+sees(p,true));
 p=people();run(p.sql+asks(p)+as(p.b,says(approve(p),'approved'))+state(p.a,p.b,'accepted')+state(p.b,p.a,null)+sees(p,false));
});
test('a waiting request of my own is accepted with it, and pressing twice ends in the same place',()=>{
 let p=people();run(p.sql+asks(p)+asks(p,p.b,p.A)+as(p.b,says(approve(p,'at_once'),'approved_and_following')+says(approve(p,'at_once'),'approved_and_following')+says(approve(p),'approved_and_following'))+state(p.b,p.a,'accepted'));
 p=people();run(p.sql+asks(p)+as(p.b,says(approve(p),'approved')+says(approve(p),'approved'))+state(p.b,p.a,null));
});
test('withdrawn first: nothing is written in either direction',()=>{
 const p=people();run(p.sql+asks(p)+as(p.a,check(`public.act_social_follow('${p.B}','cancel')`,'Cancel'))+as(p.b,says(approve(p,'at_once'),'gone')+says(approve(p,'request'),'gone')+says("public.approve_follow('fb_nobody_here','at_once')",'gone'))+state(p.a,p.b,null)+state(p.b,p.a,null));
});
test('someone who declined or removed me gets an ordinary request, and only if the button said so',()=>{
 for(const no of ['decline','remove']){
  const p=people(),before=p.sql+asks(p,p.b,p.A)+(no==='remove'?as(p.a,check(`public.act_social_follow('${p.B}','approve')`,'Approve')):'')+as(p.a,check(`public.act_social_follow('${p.B}','${no}')`,no))+asks(p);
  const mode=want=>as(p.b,check(`(select follow_back from public.social_connections() where direction='incoming')='${want}' and (select follow_back from public.social_person('${p.A}'))='${want}'`,'Shown choice'));
  run(before+mode('request')+as(p.b,says(approve(p,'at_once'),'approved_but_changed'))+state(p.a,p.b,'accepted')+state(p.b,p.a,null)+as(p.b,says(`public.follow_back('${p.A}')`,'changed'))+state(p.b,p.a,null));
  run(before+as(p.b,says(approve(p,'request'),'approved_and_requested'))+state(p.a,p.b,'accepted')+state(p.b,p.a,'pending')+sees(p,false));
 }
 // My own unfollow isn't their no. A row from before 0216 has no writer and counts as one.
 const p=people(),unfollowed=p.sql+asks(p,p.b,p.A)+as(p.a,check(`public.act_social_follow('${p.B}','approve')`,'Approve'))+as(p.b,check(`public.act_social_follow('${p.A}','unfollow')`,'Unfollow'))+asks(p);
 run(unfollowed+as(p.b,says(approve(p,'request'),'approved_but_changed')+says(`public.follow_back('${p.A}')`,'accepted'))+state(p.b,p.a,'accepted'));
 run(unfollowed+`update public.share_follow_opt_outs set written_by=null where follower_id='${p.b}';`+as(p.b,says(approve(p,'at_once'),'approved_but_changed'))+state(p.b,p.a,null));
});
test('nobody becomes a follower with follow_back unless that person follows them now',()=>{
 const p=people();
 run(p.sql+as(p.b,says(`public.follow_back('${p.A}')`,'changed'))+state(p.b,p.a,null)+asks(p)+as(p.b,says(`public.follow_back('${p.A}')`,'changed'))+state(p.b,p.a,null)
  +as(p.b,says(approve(p),'approved'))+as(p.a,check(`public.act_social_follow('${p.B}','unfollow')`,'Unfollow'))+as(p.b,says(`public.follow_back('${p.A}')`,'changed'))+state(p.b,p.a,null));
 assert.throws(()=>run(p.sql+as(p.b,`insert into public.follows(follower_id,followee_id,status)values('${p.b}','${p.a}','accepted');`)),/permission denied/);
 for(const role of ['anon','service_role'])for(const call of [`public.approve_follow('x','at_once')`,`public.follow_back('x')`,`public.follow_back_mode('${p.a}','${p.b}')`])assert.throws(()=>run(`set local role ${role};select ${call};`),/permission denied/);
 assert.throws(()=>run(p.sql+as(p.b,`select public.follow_back_mode('${p.b}','${p.a}');`)),/permission denied/);
 assert.throws(()=>run(p.sql+asks(p)+as(p.b,`select ${approve(p,'yes')};`)),/Unknown follow back/);
});
test('the approval notice goes to the person who asked, not to the one who followed back',()=>{
 const p=people(),notice=(who,other,want)=>as(who,check(`(select approved_at is not null from public.social_connections() where direction='outgoing' and handle='${other}') is ${want}`,'Notice'));
 // One transaction has one now(); a real request is older than its approval.
 const older=`update public.follows set created_at=now()-interval '1 hour' where follower_id='${p.a}';`;
 run(p.sql+asks(p)+older+notice(p.a,p.B,false)+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+notice(p.a,p.B,true)+notice(p.b,p.A,false));
 run(p.sql+asks(p)+older+asks(p,p.b,p.A)+`update public.follows set created_at=now()-interval '2 hours' where follower_id='${p.b}';`+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+notice(p.b,p.A,false));
 // What the asker can read says nothing about a choice not to follow back.
 run(p.sql+asks(p)+older+as(p.b,says(approve(p),'approved'))+as(p.a,check(`(select count(*) from public.social_connections())=1 and (select follow_back is null from public.social_connections()) and (select not follows_you and follow_back is null from public.social_person('${p.B}'))`,'The asker learns too much')));
});
const session=sql=>new Promise(done=>{const child=spawn('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1']);let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('close',code=>done({code,out,err}));child.stdin.end(sql);});
const call=(who,expr)=>`begin;${actor(who)}select 'answer:'||(${expr})::text;commit;`;
test('withdraw against approve, and two people approving each other, 20 rounds: always both or nothing, never stuck',{timeout:60000},async()=>{
 const seen={gone:0,both:0};
 for(let i=0;i<20;i++){
  const p=people();runCommitted(p.sql+`insert into public.follows(follower_id,followee_id)values('${p.a}','${p.b}');`);
  try{
   const jobs=[call(p.a,`public.act_social_follow('${p.B}','cancel')`),call(p.b,approve(p,'at_once'))];if(i%2)jobs.reverse();
   for(const r of await Promise.all(jobs.map(session)))assert.equal(r.code,0,r.err);
   const rows=run(`select count(*)||':'||count(*) filter(where status='accepted') from public.follows where '${p.a}' in(follower_id,followee_id);`).trim();
   assert.ok(rows==='0:0'||rows==='2:2',rows);seen[rows==='0:0'?'gone':'both']++;
   runCommitted(`delete from public.follows where '${p.a}' in(follower_id,followee_id);insert into public.follows(follower_id,followee_id)values('${p.a}','${p.b}'),('${p.b}','${p.a}');`);
   const both=await Promise.all([session(call(p.b,approve(p,'at_once'))),session(call(p.a,`public.approve_follow('${p.B}','at_once')`))]);
   for(const r of both){assert.equal(r.code,0,r.err);assert.match(r.out,/answer:approved_and_following/);}
  }finally{runCommitted(`delete from public.posts where user_id in('${p.a}','${p.b}');delete from public.profiles where id in('${p.a}','${p.b}');delete from auth.users where id in('${p.a}','${p.b}');`);}
 }
 assert.equal(seen.gone+seen.both,20);
});
test('undoing 0216 brings the earlier functions back and keeps the follows',()=>{
 const strip=sql=>sql.replace(/^begin;\s*/m,'').replace(/\s*commit;\s*$/m,'');
 const down=strip(readFileSync(new URL('../../supabase/rollbacks/0216_follow_back.down.sql',import.meta.url),'utf8')),up=strip(readFileSync(new URL('../../supabase/migrations/0216_follow_back.sql',import.meta.url),'utf8'));
 const p=people();run(p.sql+asks(p)+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+down+state(p.b,p.a,'accepted')+check("to_regprocedure('public.approve_follow(text,text)') is null",'Still there')+as(p.b,check(`(select count(*) from public.social_connections())=2`,'Old read'))+up+as(p.b,says(approve(p),'approved_and_following')));
});
