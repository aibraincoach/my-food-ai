// #2018: who is told about a follow request, and how often. Run only in an owned loopback stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {run,check,actor} from './sharing-helpers.mjs';
const name=id=>'fn_'+id.slice(0,8);
function people(){const a=randomUUID(),b=randomUUID(),c=randomUUID();return {a,b,c,sql:[a,b,c].map(id=>`insert into auth.users(id)values('${id}');insert into public.profiles(id,handle)values('${id}','${name(id)}') on conflict(id) do update set handle=excluded.handle;`).join('')
 +[a,b].map(id=>`insert into public.push_subscriptions(user_id,endpoint,keys)values('${id}','https://fcm.googleapis.com/${id}','{}');`).join('')};}
const ask=(who,whom)=>actor(who)+`select public.request_social_follow('${name(whom)}');reset role;`;
const act=(who,whom,action)=>actor(who)+check(`public.act_social_follow('${name(whom)}','${action}')`,action)+'reset role;';
const told=(who,want)=>`set local role service_role;`+check(`(select coalesce(string_agg(person||' '||handle||' '||locale||' '||back,',' order by person),'') from public.claim_follow_notices('${who}'))='${want}'`,'Wrong people told')+'reset role;';
test('one notice to the person asked, in the language of their last meal; none twice, none without a phone, none to the asker',()=>{
 const p=people(),meal=(ago,locale)=>`set local session_replication_role=replica;insert into public.posts(user_id,caption,status,visibility,author_locale,share_code,created_at)values('${p.b}','x','ready','only_me','${locale}','${ago===1?'Fn2Fn2F2':'Fn5Fn5F5'}',now()-interval '${ago} hours');set local session_replication_role=origin;`;
 run(p.sql+ask(p.a,p.b)+ask(p.a,p.c)+told(p.b,'')+told(p.a,`${p.b} ${name(p.a)} en at_once`)+told(p.a,''));
 run(p.sql+meal(1,'ja')+meal(5,'en')+ask(p.a,p.b)+told(p.a,`${p.b} ${name(p.a)} ja at_once`));
 run(p.sql+ask(p.b,p.a)+act(p.a,p.b,'approve')+ask(p.a,p.b)+told(p.a,`${p.b} ${name(p.a)} en already`));
});
test('nothing after a withdrawal, an answer or ten minutes; asking again within a day stays quiet, after a day it does not',()=>{
 const p=people(),one=`${p.b} ${name(p.a)} en at_once`;
 run(p.sql+ask(p.a,p.b)+act(p.a,p.b,'cancel')+told(p.a,''));
 run(p.sql+ask(p.a,p.b)+act(p.b,p.a,'approve')+told(p.a,''));
 run(p.sql+ask(p.a,p.b)+`update public.follows set created_at=now()-interval '11 minutes' where follower_id='${p.a}';`+told(p.a,''));
 const again=p.sql+ask(p.a,p.b)+told(p.a,one)+act(p.a,p.b,'cancel')+ask(p.a,p.b);
 run(again+told(p.a,''));run(again+`update public.follow_request_notices set sent_at=now()-interval '25 hours' where follower_id='${p.a}';`+told(p.a,one));
});
test('following back someone who once said no tells them; following back at once tells nobody',()=>{
 const p=people(),approve=back=>actor(p.b)+`select public.approve_follow('${name(p.a)}','${back}');reset role;`;
 run(p.sql+ask(p.a,p.b)+approve('at_once')+told(p.b,''));
 run(p.sql+ask(p.b,p.a)+act(p.a,p.b,'decline')+ask(p.a,p.b)+approve('request')+told(p.b,`${p.a} ${name(p.b)} en already`));
});
test('no page can read or claim notices',()=>{
 for(const role of ['anon','authenticated'])for(const call of ['* from public.follow_request_notices',`public.claim_follow_notices('${randomUUID()}')`])assert.throws(()=>run(`set local role ${role};select ${call};`),/permission denied/);
});
test('withdrawn is said only of a request I was told about that its sender took back',()=>{
 const p=people(),start=p.sql+ask(p.a,p.b),sent=told(p.a,`${p.b} ${name(p.a)} en at_once`),says=(who,want)=>actor(who)+check(`public.withdrawn_follow_request('${name(p.a).toUpperCase()}') is not distinct from ${want?`'${want}'`:'null'}`,'Withdrawn')+'reset role;';
 run(start+sent+says(p.b,null)+act(p.a,p.b,'cancel')+says(p.b,name(p.a))+says(p.c,null)+says(p.a,null)+ask(p.a,p.b)+says(p.b,null));
 run(start+act(p.a,p.b,'cancel')+says(p.b,null));
 run(start+sent+act(p.b,p.a,'decline')+says(p.b,null));
 run(start+sent+act(p.b,p.a,'approve')+says(p.b,null)+act(p.b,p.a,'remove')+says(p.b,null));
 run(start+sent+act(p.b,p.a,'approve')+act(p.a,p.b,'unfollow')+says(p.b,null));
 assert.throws(()=>run(`set local role anon;select public.withdrawn_follow_request('x');`),/permission denied/);
});
