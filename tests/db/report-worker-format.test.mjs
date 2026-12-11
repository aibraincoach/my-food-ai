import test from 'node:test';import assert from 'node:assert/strict';import{run}from'./sharing-helpers.mjs';
test('old workers cannot consume report jobs; current format claims the unchanged owned job shape',()=>{
 const output=run(`do $proof$ declare job_id uuid:=gen_random_uuid();claimed public.jobs;old_format integer;begin
 insert into public.jobs(id,post_id,kind,priority,status,payload)values(job_id,null,'report_mail',-32768,'queued','{}');
 for old_format in 2..3 loop
  begin perform public.claim_owned_job(old_format);raise exception 'Old worker was admitted';exception when invalid_parameter_value then null;end;
 end loop;
 if (select status from public.jobs where id=job_id)<>'queued' then raise exception 'Old worker changed job';end if;
 if has_function_privilege('service_role','public.claim_owned_job(timestamptz)','execute') or has_function_privilege('service_role','public.claim_job(timestamptz)','execute') then raise exception 'Unversioned worker remains admitted';end if;
 claimed:=public.claim_owned_job(4);
 if claimed.id is distinct from job_id or claimed.kind<>'report_mail' or claimed.post_id is not null or claimed.status<>'running' or claimed.attempts<>1 or (claimed.payload->>'post_ownership')::boolean is distinct from true then raise exception 'Current owned claim changed';end if;
 end $proof$;select 'report-worker-format passed';`);assert.match(output,/report-worker-format passed/);
});
