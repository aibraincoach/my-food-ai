// Full migrated disposable stack only; all fixture and rollback DDL is rolled back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {run,check,actor,fixture} from './sharing-helpers.mjs';
import {effectiveFunctions} from '../fixtures/sql-functions.mjs';
const options={skip:process.env.MFA_TEST_DISPOSABLE!=='1'};
const source=readFileSync(new URL('../../supabase/rollbacks/0112_profile_display_names.sql',import.meta.url),'utf8');
const first=source.indexOf('\nbegin;'),last=source.lastIndexOf('\ncommit;');
assert.ok(first>=0&&last>first);
const rollback=source.slice(first+'\nbegin;'.length,last);
// Rehearse the historical rollback against its own forward bodies, inside the
// same rolled-back transaction. Later migrations must remain protected.
const forward=effectiveFunctions(new URL('../../supabase/migrations',import.meta.url).pathname,
 file=>file.endsWith('/0112_profile_display_names.sql')?readFileSync(file,'utf8'):'');
const baseline=['search_social_people(text)','social_person(text)'].map(key=>{
 const fn=forward.get(key);assert.ok(fn,`Missing0112 baseline ${key}`);
 // 0167 changes these RPCs' row type (adds example), so the 0112 shape must be dropped in first.
 return 'drop function public.'+key+';\n'+fn.sql.replace(/^create function/i,'create or replace function');
}).join('\n');
test('0112 rollback restores old discovery shapes while preserving entered names, safeguards and RPC grants',options,()=>{
 const f=fixture();
 let sql=baseline+f.sql+`update public.profiles set display_name='Ray Tan' where id='${f.owner}';update public.profiles set display_name='田中 太郎' where id='${f.follower}';`+rollback;
 sql+=check(`(select display_name from public.profiles where id='${f.owner}')='Ray Tan' and (select display_name from public.profiles where id='${f.follower}')='田中 太郎'`,'Rollback erased entered names');
 sql+=check("exists(select 1 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_display_name_valid') and exists(select 1 from pg_trigger where tgrelid='public.profiles'::regclass and tgname='normalize_profile_display_name')",'Rollback removed name safeguards');
 for(const role of ['authenticated','anon','service_role'])sql+=check(`not has_function_privilege('${role}','public.set_my_display_name(text)','EXECUTE')`,'Rollback left setter enabled');
 sql+=actor(f.follower)+check(`exists(select 1 from public.search_social_people('public_${f.owner.slice(0,8)}') p where not(to_jsonb(p)?'display_name'))`,'Old search shape or grants not restored');
 sql+=check(`exists(select 1 from public.social_person('public_${f.owner.slice(0,8)}') p where not(to_jsonb(p)?'display_name'))`,'Old person shape or grants not restored');
 sql+=`update public.profiles set display_name=U&'\\3000Kept\\3000' where id='${f.follower}';`+check(`(select display_name from public.profiles where id='${f.follower}')='Kept'`,'Rollback lost normalization');
 sql+="do $$begin begin update public.profiles set display_name=E'a\\nb' where id=auth.uid();raise exception 'Rollback lost validation';exception when check_violation then null;end;end$$;";
 run(sql);
});
test('0112 rollback refuses a newer RPC body before replacing it',options,()=>{
 const changed="drop function public.search_social_people(text);create or replace function public.search_social_people(p_query text) returns table(handle text,avatar_url text,display_name text) language sql security definer set search_path=public,pg_temp as $$select null::text,null::text,null::text where false$$;";
 assert.throws(()=>run(changed+rollback),error=>/MFA1561 source body changed/.test(String(error.stderr??error.message)));
});

test('0112 rollback refuses the actual later anonymous identity gates',options,()=>{
 run(check("to_regprocedure('public.joined_uid()') is not null",'Current anonymous gates missing'));
 assert.throws(()=>run(rollback),error=>/MFA1561 source body changed/.test(String(error.stderr??error.message)));
});
