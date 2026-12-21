import assert from 'node:assert/strict';import{execFileSync}from'node:child_process';import{randomUUID}from'node:crypto';
export function connection(){const value=process.env.TEST_SQL_DATABASE_URL;assert.ok(value,'Disposable TEST_SQL_DATABASE_URL required');const u=new URL(value);assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/postgres','Owned loopback postgres only');return value;}
export const run=sql=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='5s';\n"+sql+'\nrollback;',encoding:'utf8',timeout:12000,maxBuffer:1024**2});
export const runCommitted=sql=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='30s';\n"+sql+'\ncommit;',encoding:'utf8',timeout:120000,maxBuffer:1024**2});
/** Remove committed public-feed paging and projection-test users from the shared disposable DB. */
export function cleanupCommittedPublicFeedFixtures(){
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 return `do $c$ declare u uuid; begin
  for u in select id from public.profiles where handle ~ '^(pf[a-z]_|person_|cap_|tail_|future_|real_|discover_|discover_fill_|official_|viewer_)' loop
   delete from public.meal_group_posts where user_id=u;
   delete from public.meal_groups where user_id=u;
   delete from public.posts where user_id=u;
   delete from public.profiles where id=u;
   delete from auth.users where id=u;
  end loop;
 end $c$;`;
}
export const check=(expr,msg)=>`do $$begin if (${expr}) is not true then raise exception '${msg}';end if;end$$;`;
export const publicFeedEatenAt=(slot=0)=>`now()+interval '299 seconds'-(${slot}*interval '1 millisecond')`;
export const anon="set local role anon;select set_config('request.jwt.claims','{}',true);";
export const actor=id=>`set local role authenticated;select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',true);`;
export function fixture(){const owner=randomUUID(),follower=randomUUID(),posts=Object.fromEntries(['everyone','only_me','followers','deleted','processing'].map(k=>[k,randomUUID()]));return{owner,follower,posts,sql:`insert into auth.users(id)values('${owner}'),('${follower}');insert into public.profiles(id,handle)values('${owner}','public_${owner.slice(0,8)}'),('${follower}','public_${follower.slice(0,8)}');insert into public.posts(id,user_id,caption,visibility,status,deleted_at)values${Object.entries(posts).map(([k,id])=>`('${id}','${owner}','${k}','${['everyone','only_me','followers'].includes(k)?k:'everyone'}','${k==='processing'?'processing':'ready'}',${k==='deleted'?'now()':'null'})`).join(',')};insert into public.follows(follower_id,followee_id,status)values('${follower}','${owner}','accepted');`};}
