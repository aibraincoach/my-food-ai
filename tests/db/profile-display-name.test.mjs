// Draft-schema cases are deliberately gated: planner must review/assign/apply the
// docs/sql draft to a disposable stack first. These skips are NOT a Done verdict.
import test from 'node:test';import {randomUUID,createHash} from 'node:crypto';
import {run,check,actor,anon,fixture} from './sharing-helpers.mjs';
const draft={skip:process.env.MFA_1561_DRAFT_SCHEMA!=='1'};
const service="reset role;set local role service_role;select set_config('request.jwt.claims','{}',true);";
test('owner name trims in database, changes/clears, survives a separate read; foreign writes stay denied',draft,()=>{
 const f=fixture();let sql=f.sql+actor(f.owner)+"select public.set_my_display_name(U&'\\00a0\\3000Ray Tan\\3000\\feff');";
 sql+=check(`(select display_name from public.profiles where id='${f.owner}')='Ray Tan'`,'DB did not trim name');
 sql+="select public.set_my_display_name('田中 太郎');"+check(`(select display_name from public.profiles where id='${f.owner}')='田中 太郎'`,'Name did not persist');
 sql+=`update public.profiles set display_name='must not change' where id='${f.follower}';reset role;`+check(`(select display_name from public.profiles where id='${f.follower}') is null`,'Other owner changed');
 sql+=actor(f.owner)+"update public.profiles set display_name=E' \\t\\n ';"+check(`(select display_name from public.profiles where id='${f.owner}') is null`,'Empty did not clear');
 sql+="do $$begin begin perform public.set_my_display_name(repeat('太',81));raise exception 'Length bound missing';exception when check_violation then null;end;begin perform public.set_my_display_name(E'a\\nb');raise exception 'Control character allowed';exception when check_violation then null;end;end$$;";
 sql+="do $$begin begin perform public.set_my_display_name('A'||chr(133)||'B');raise exception 'C1 control allowed';exception when check_violation then null;end;end$$;select public.set_my_display_name(repeat('🍚',80));"+check(`(select char_length(display_name) from public.profiles where id='${f.owner}')=80`,'Unicode length differs');run(sql);
});
test('English case-insensitive partial and Japanese name matches preserve bounded identity-only search',draft,()=>{
 const f=fixture();let sql=f.sql+`update public.profiles set display_name='Ray Tan' where id='${f.owner}';update public.profiles set display_name='田中 太郎' where id='${f.follower}';`+actor(f.follower);
 sql+=check(`(select count(*) from public.search_social_people('tAn') where handle='public_${f.owner.slice(0,8)}')=1`,'English partial name missing');
 sql+=check(`(select count(*) from public.search_social_people('田中') where handle='public_${f.follower.slice(0,8)}')=1`,'Japanese partial name missing');
 sql+=check(`not exists(select 1 from public.profiles where id='${f.owner}')`,'Other base profile exposed');
 sql+=check(`(select display_name from public.social_person('public_${f.owner.slice(0,8)}'))='Ray Tan'`,'Profile header name missing');
 sql+=`reset role;update public.profiles set display_name='literal%_name' where id='${f.owner}';`+actor(f.follower);
 sql+=check(`(select count(*) from public.search_social_people('%_') where handle='public_${f.owner.slice(0,8)}')=1`,'Wildcard name token not literal');run(sql);
});
test('anonymous search/person/name write remain inaccessible and search limiter is still thirty per minute',draft,()=>{
 const f=fixture();let sql=f.sql+anon;
 for(const call of ["public.search_social_people('Tan')","public.social_person('public_test')","public.set_my_display_name('Name')"])sql+=`do $$begin begin perform * from ${call};raise exception 'Anonymous RPC allowed';exception when insufficient_privilege then null;end;end$$;`;
 sql+='reset role;'+actor(f.owner)+"do $$begin for i in 1..30 loop perform * from public.search_social_people('nonexistent_fixture');end loop;begin perform * from public.search_social_people('nonexistent_fixture');raise exception 'Limiter missing';exception when sqlstate 'PT429' then null;end;end$$;";run(sql);
});
test('display names do not widen meal/link previews; 0094 audience matrix remains unchanged',draft,()=>{
 const f=fixture(),sha=createHash('sha256').update(randomUUID()).digest('hex'),label='DISPLAY_NAME_MUST_STAY_OFF_MEALS';
 let sql=f.sql+`update public.profiles set display_name='${label}' where id='${f.owner}';`+actor(f.follower);
 for(const level of ['everyone','followers','only_me'])sql+=check(`(select count(*)from public.read_social_cards('${f.posts[level]}'))=${level==='only_me'?0:1}`,'0094 audience changed');
 sql+=check(`not exists(select 1 from public.read_social_cards() card where card ? 'display_name' or card::text like '%${label}%')`,'Social meal name leaked');
 sql+=service+check(`public.replace_meal_share_link('${f.posts.only_me}','${f.owner}','${sha}','${'A'.repeat(16)}.${'B'.repeat(51)}','v1',true)`,'Link setup failed');
 for(const shown of [false,true]){
  sql+=check(`public.configure_meal_share_link('${f.posts.only_me}','${f.owner}',true,${shown})`,'Name setting failed');
  sql+=check(`not(public.read_meal_share_link('${sha}') ? 'display_name') and public.read_meal_share_link('${sha}')::text not like '%${label}%'`,'Link preview leaked display name');
 }
 sql+=check(`not exists(select 1 from public.read_public_meals(array['${f.posts.everyone}']::uuid[]) card where card ? 'display_name' or card::text like '%${label}%')`,'Public meal name leaked');run(sql);
});
