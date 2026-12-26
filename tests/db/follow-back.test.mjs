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
 const p=people();run(p.sql+asks(p)+as(p.a,check(`public.act_social_follow('${p.B}','cancel')`,'Cancel'))+as(p.b,says(approve(p,'at_once'),'gone')+says(approve(p,'request'),'gone')+says("public.approve_follow('fb_nobody_here','at_once')",'not_waiting'))+state(p.a,p.b,null)+state(p.b,p.a,null));
});
test('someone who declined or removed me gets an ordinary request, and only if the button said so',()=>{
 for(const no of ['decline','remove']){
  const p=people(),before=p.sql+asks(p,p.b,p.A)+(no==='remove'?as(p.a,check(`public.act_social_follow('${p.B}','approve')`,'Approve')):'')+as(p.a,check(`public.act_social_follow('${p.B}','${no}')`,no))+asks(p);
  const mode=want=>as(p.b,check(`(select follow_back from public.follow_news() where kind='asked')='${want}' and (select follow_back from public.social_person('${p.A}'))='${want}'`,'Shown choice'));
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
 for(const role of ['anon','service_role'])assert.throws(()=>run(`set local role ${role};select * from public.follow_news();`),/permission denied/);
 for(const role of ['anon','service_role'])for(const call of [`public.approve_follow('x','at_once')`,`public.follow_back('x')`,`public.follow_back_mode('${p.a}','${p.b}')`,`public.lock_follow_pair('${p.a}','${p.b}')`])assert.throws(()=>run(`set local role ${role};select ${call};`),/permission denied/);
 assert.throws(()=>run(p.sql+as(p.b,`select public.follow_back_mode('${p.b}','${p.a}');`)),/permission denied/);
 assert.throws(()=>run(p.sql+asks(p)+as(p.b,`select ${approve(p,'yes')};`)),/Unknown follow back/);
});
const older=(p,who=p.a,hours=1)=>`update public.follows set created_at=now()-interval '${hours} hours' where follower_id='${who}';`; // One transaction has one now(); a real request is older than its approval.
const news=(who,want)=>as(who,check(`(select coalesce(string_agg(kind||' '||handle||' '||coalesce(other_way,'-')||' '||coalesce(follow_back,'-'),',' order by kind),'') from public.follow_news())='${want}'`,'News is not '+want.replace(/'/g,'')));
test('the card holds the name, the meals I may see, the month joined and what the button may say',()=>{
 const p=people();run(p.sql+`update public.profiles set display_name='Mika T',created_at='2026-11-20' where id='${p.a}';insert into public.posts(user_id,caption,status,visibility,eaten_at)values('${p.a}','x','ready','only_me',now());`+asks(p)
  +as(p.b,check(`(select (kind,handle,display_name,meals,joined,other_way,follow_back)=('asked','${p.A}','Mika T',0::bigint,'2026-11',null,'at_once') is not false and meals=0 and other_way is null from public.follow_news())`,'Card'))+news(p.a,''));
 run(p.sql+asks(p,p.b,p.A)+asks(p)+news(p.b,`asked ${p.A} pending at_once`));
});
test("'gone' means withdrawn: never after I declined or removed them, on this page or another",()=>{
 const p=people();
 run(p.sql+asks(p)+as(p.b,check(`public.act_social_follow('${p.A}','decline')`,'Decline')+says(approve(p,'at_once'),'not_waiting')));
 run(p.sql+asks(p)+as(p.b,check(`public.act_social_follow('${p.A}','approve')`,'Approve')+check(`public.act_social_follow('${p.A}','remove')`,'Remove')+says(approve(p,'at_once'),'not_waiting')));
});
test('the card counts the same meals as the profile, whether or not I follow them already',()=>{
 for(const known of [false,true]){
  const p=people(),meals=['everyone','followers','only_me'].map(level=>`insert into public.posts(user_id,caption,status,visibility,eaten_at)values('${p.a}','x','ready','${level}',now());`).join('');
  run(p.sql+meals+(known?asks(p,p.b,p.A)+as(p.a,check(`public.act_social_follow('${p.B}','approve')`,'Approve')):'')+asks(p)+as(p.b,check(`(select meals from public.follow_news() where kind='asked')=${known?3:1} and (select meals from public.follow_news() where kind='asked')=(select meals from public.social_person('${p.A}'))`,'Meals')));
 }
});
test('after an approval each side reads what happened, and the asker nothing about a choice not to follow back',()=>{
 const p=people();
 run(p.sql+asks(p)+older(p)+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+news(p.a,`answered ${p.B} back -`)+news(p.b,`approved ${p.A} back at_once`));
 run(p.sql+asks(p)+older(p)+as(p.b,says(approve(p),'approved'))+news(p.b,`approved ${p.A} - at_once`)+news(p.a,`answered ${p.B} - -`)
  +as(p.a,check(`(select not follows_you and follow_back is null from public.social_person('${p.B}'))`,'The asker learns too much')));
 // Declined me before, and now my own request waits: the asker still reads the same as with no follow back at all.
 run(p.sql+asks(p,p.b,p.A)+as(p.a,check(`public.act_social_follow('${p.B}','decline')`,'Decline'))+asks(p)+older(p)+as(p.b,says(approve(p,'request'),'approved_and_requested'))+older(p,p.b,0)
  +as(p.a,check(`(select other_way is null from public.follow_news() where kind='answered') and (select count(*) from public.follow_news() where kind='asked')=1`,'Asker')));
 run(p.sql+asks(p,p.b,p.A)+older(p,p.b,9)+as(p.a,check(`public.act_social_follow('${p.B}','approve')`,'Approve'))+`alter table public.follows disable trigger stamp_follow_acceptance;update public.follows set accepted_at=now()-interval '8 hours' where follower_id='${p.b}';alter table public.follows enable trigger stamp_follow_acceptance;`+asks(p)+older(p)+as(p.b,says(approve(p),'approved_and_following'))+as(p.b,check(`(select other_way from public.follow_news() where kind='approved')='already'`,'Already')));
});
test('my followers list says who I follow and how I can follow back; on another person\'s list it says neither',()=>{
 const p=people(),row=(who,whose,want)=>as(who,check(`(select coalesce(my_follow,'-')||' '||coalesce(follow_back,'-') from public.social_lists('${whose}') where direction='followers')='${want}'`,'List'));
 run(p.sql+asks(p)+as(p.b,says(approve(p),'approved'))+row(p.b,p.B,'- at_once')+row(p.a,p.B,'- -')+as(p.b,says(`public.follow_back('${p.A}')`,'accepted'))+row(p.b,p.B,'accepted at_once'));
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
 const p=people();run(p.sql+asks(p)+as(p.b,says(approve(p,'at_once'),'approved_and_following'))+down+state(p.b,p.a,'accepted')+check("to_regprocedure('public.approve_follow(text,text)') is null and to_regprocedure('public.follow_news()') is null",'Still there')+as(p.b,check(`(select count(*) from public.social_connections())=2 and (select count(*) from public.social_lists('${p.B}'))=2`,'Old read'))+up+as(p.b,says(approve(p),'approved_and_following')));
});
