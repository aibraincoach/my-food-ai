// Main-only disposable schema: these cases run BEFORE installing the draft.
// Each whole apply is inside a rolled-back transaction; never production.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {run,check} from './sharing-helpers.mjs';
const enabled=process.env.MFA_1561_ACL_REHEARSAL==='1',options={skip:!enabled};
const source=readFileSync(new URL('../../supabase/migrations/0112_profile_display_names.sql',import.meta.url),'utf8');
const first=source.indexOf('\nbegin;'),last=source.lastIndexOf('\ncommit;');assert.ok(first>=0&&last>first);
// Preserve the outer helper's rollback instead of committing its ACL fixtures.
const apply=source.slice(first+'\nbegin;'.length,last);
const noPriorSchema=check("not exists(select 1 from pg_attribute where attrelid='public.profiles'::regclass and attname='display_name' and not attisdropped)",'ACL rehearsal requires main-only schema');
const acl=(target)=>`(select coalesce(jsonb_agg(jsonb_build_object('grantor',a.grantor,'grantee',a.grantee,'privilege',a.privilege_type,'grantable',a.is_grantable) order by a.grantor,a.grantee,a.privilege_type,a.is_grantable),'[]'::jsonb) from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.${target}(text)'::regprocedure)`;
function failure(sql,pattern){assert.throws(()=>run(sql),error=>pattern.test(String(error.stderr??error.message)));}
test('forward replacement preserves owner, grant options and delegated grantor despite broader CREATE defaults',options,()=>{
 let sql=noPriorSchema+`alter function public.search_social_people(text) owner to service_role;alter function public.social_person(text) owner to service_role;
 revoke all on function public.search_social_people(text),public.social_person(text) from public,anon,authenticated;
 set local role service_role;grant execute on function public.search_social_people(text) to authenticated with grant option;grant execute on function public.social_person(text) to authenticated;
 set local role authenticated;grant execute on function public.search_social_people(text) to service_role;reset role;
 alter default privileges in schema public grant execute on functions to anon,service_role;
 create temporary table expected_rpc_acl as select 'search_social_people'::text as name,${acl('search_social_people')} as acl union all select 'social_person',${acl('social_person')};`;
 sql+=apply;
 for(const name of ['search_social_people','social_person'])sql+=check(`(select pg_get_userbyid(proowner) from pg_proc where oid='public.${name}(text)'::regprocedure)='service_role'`,'Original owner lost')+check(`${acl(name)}=(select acl from expected_rpc_acl where name='${name}')`,'Original exact grant graph lost');
 sql+=check("has_function_privilege('authenticated','public.set_my_display_name(text)','EXECUTE') and not has_function_privilege('anon','public.set_my_display_name(text)','EXECUTE') and not has_function_privilege('service_role','public.set_my_display_name(text)','EXECUTE')",'Setter inherited extra default grants');
 run(sql);
});
test('dependent RPC view aborts before destructive replacement without CASCADE',options,()=>{
 failure(noPriorSchema+"create temporary view mfa1561_dependent as select * from public.search_social_people('fixture');"+apply,/MFA1561 dependent RPC objects/);
});
test('changed original RPC body is refused rather than overwritten',options,()=>{
 failure(noPriorSchema+"create or replace function public.search_social_people(p_query text) returns table(handle text,avatar_url text) language sql security definer set search_path=public,pg_temp as $$select null::text,null::text where false$$;"+apply,/MFA1561 source body changed/);
});
test('ACL drift after snapshot aborts before DROP instead of replacing the newer permissions',options,()=>{
 const injected=apply.replace('-- Recheck full definition/owner immediately before DROP;',"grant execute on function public.search_social_people(text) to anon;\n-- Recheck full definition/owner immediately before DROP;");
 assert.notEqual(injected,apply);failure(noPriorSchema+injected,/MFA1561 RPC ACL changed since snapshot/);
});
