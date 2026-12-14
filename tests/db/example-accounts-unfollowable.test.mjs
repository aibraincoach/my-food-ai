// Round 49: official example accounts cannot be followed, by any path. Run only in an owned loopback stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {run,check,actor} from './sharing-helpers.mjs';
const digest=value=>createHash('sha256').update(value).digest('hex');
function fixture(enabled=true){
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const example=randomUUID(),person=randomUUID(),viewer=randomUUID(),post=randomUUID();
 const handle=id=>'example49_'+id.slice(0,8);
 return {example,person,viewer,post,handle,sql:`insert into auth.users(id)values('${example}'),('${person}'),('${viewer}');`+
  `insert into public.profiles(id,handle)values('${example}','${handle(example)}'),('${person}','${handle(person)}'),('${viewer}','${handle(viewer)}');`+
  `insert into public.official_example_accounts(user_id,enabled)values('${example}',${enabled});`+
  `insert into public.posts(id,user_id,status,visibility,caption)values('${post}','${example}','ready','everyone','Example meal');`};
}
const refused=(statement,msg)=>`do $$begin begin ${statement}; raise exception '${msg}'; exception when insufficient_privilege then null; end; end$$;`;

for(const enabled of [true,false])test(`an ${enabled?'enabled':'disabled'} example account refuses every follow write`,()=>{
 const f=fixture(enabled);let sql=f.sql;
 sql+=refused(`insert into public.follows(follower_id,followee_id)values('${f.viewer}','${f.example}')`,'Direct follow of an example account was stored');
 sql+=`insert into public.follows(follower_id,followee_id)values('${f.viewer}','${f.person}');`;
 sql+=refused(`update public.follows set followee_id='${f.example}' where follower_id='${f.viewer}' and followee_id='${f.person}'`,'A follow was moved onto an example account');
 sql+=actor(f.viewer)+refused(`perform public.request_social_follow('${f.handle(f.example)}')`,'The follow RPC followed an example account')+'reset role;';
 sql+=check(`not exists(select 1 from public.follows where followee_id='${f.example}')`,'An example follow exists');
 sql+=check(`exists(select 1 from public.follows where follower_id='${f.viewer}' and followee_id='${f.person}')`,'An ordinary follow was lost');
 run(sql);
});

test('a share link from an example account lands without following it',()=>{
 const f=fixture(),token=digest(f.post);let sql=f.sql+'set local role service_role;';
 sql+=check(`public.issue_share_attribution_token('${f.example}','${token}','meal','${f.post}',false)='issued'`,'Issue failed');
 sql+=check(`public.capture_share_attribution('${f.viewer}','${token}',null)='ignored'`,'Example share attribution was captured');
 sql+='reset role;'+check(`not exists(select 1 from public.follows where followee_id='${f.example}')`,'Share landing followed the example account');
 sql+=check(`not exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Example attribution persisted');
 run(sql);
});

test('person reads say which accounts are examples',()=>{
 const f=fixture();let sql=f.sql+actor(f.viewer);
 sql+=check(`(select example from public.social_person('${f.handle(f.example)}'))`,'Example person is not marked');
 sql+=check(`(select not example from public.social_person('${f.handle(f.person)}'))`,'Ordinary person is marked as an example');
 sql+=check(`(select example from public.search_social_people('${f.handle(f.example)}') where handle='${f.handle(f.example)}')`,'Search does not mark the example account');
 sql+=check(`(select not example from public.search_social_people('${f.handle(f.person)}') where handle='${f.handle(f.person)}')`,'Search marks an ordinary person');
 sql+='reset role;';
 run(sql);
});

test('registering an account as an example removes its follows, accepted and pending, and nobody else\'s', () => {
 const person = randomUUID(), follower = randomUUID(), requester = randomUUID(), other = randomUUID();
 let sql = `insert into auth.users(id)values('${person}'),('${follower}'),('${requester}'),('${other}');`+
  `insert into public.profiles(id,handle)values('${person}','late49_${person.slice(0,8)}'),('${follower}','late49_${follower.slice(0,8)}'),('${requester}','late49_${requester.slice(0,8)}'),('${other}','late49_${other.slice(0,8)}');`+
  `insert into public.follows(follower_id,followee_id,status)values('${follower}','${person}','accepted'),('${requester}','${person}','pending'),('${follower}','${other}','accepted');`;
 sql += check(`(select count(*) from public.follows where followee_id='${person}')=2`, 'Control: both follows exist before registration');
 sql += `insert into public.official_example_accounts(user_id,enabled)values('${person}',false);`;
 sql += check(`not exists(select 1 from public.follows where followee_id='${person}')`, 'A follow of the new example account survived');
 sql += check(`exists(select 1 from public.follows where follower_id='${follower}' and followee_id='${other}')`, 'An unrelated follow was removed');
 run(sql);
});
