import test from 'node:test';import assert from 'node:assert/strict';import{execFileSync}from'node:child_process';import{randomUUID}from'node:crypto';
const run=sql=>{const raw=process.env.TEST_SQL_DATABASE_URL;assert.ok(raw,'Disposable database required');const u=new URL(raw);assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/postgres','Loopback disposable database only');return execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',raw],{input:"begin;set local statement_timeout='5s';set local lock_timeout='1s';"+sql+'rollback;',encoding:'utf8',timeout:10000});};
const path=()=>randomUUID()+'/'+randomUUID()+'/0.jpg';const sha='a'.repeat(64);const row=p=>`insert into public.media_r2_copy(path,sha256,bytes)values('${p}','${sha}',10);`;
test('service can create/read a certificate, duplicate path refuses changed bytes',()=>{const p=path();const out=run('set local role service_role;'+row(p)+`select bytes from public.media_r2_copy where path='${p}';do $$begin begin ${row(p)}raise exception 'Duplicate path allowed';exception when unique_violation then null;end;end$$;`);assert.equal(out.trim(),'10');});
for(const role of ['anon','authenticated'])for(const op of ['select','insert','update','delete'])test(role+' cannot '+op+' certificates',()=>{const p=path();const statement=op==='select'?`perform * from public.media_r2_copy;`:op==='insert'?row(path()):op==='update'?`update public.media_r2_copy set bytes=11 where path='${p}';`:`delete from public.media_r2_copy where path='${p}';`;run(row(p)+`set local role ${role};do $$begin begin ${statement}raise exception 'Client certificate access allowed';exception when insufficient_privilege then null;end;end$$;`);});
test('service cannot UPDATE immutable certificates',()=>{const p=path();run(row(p)+`set local role service_role;do $$begin begin update public.media_r2_copy set bytes=11 where path='${p}';raise exception 'Certificate update allowed';exception when insufficient_privilege then null;end;end$$;`);});
test('invalid descriptors and traversal paths are refused',()=>{for(const [column,value]of[['sha256',"'bad'"],['bytes','-1'],['path',"'a/../b'"],['path',"'a/%2f/b'"],['path',"'/a/b'"],['path',"'a//b'"]]){const p=path();run(`set local role service_role;do $$begin begin insert into public.media_r2_copy(path,sha256,bytes)values(${column==='path'?value:"'"+p+"'"},${column==='sha256'?value:"'"+sha+"'"},${column==='bytes'?value:'10'});raise exception 'Invalid certificate allowed';exception when check_violation then null;end;end$$;`);}});
test('service can remove a retired certificate',()=>{const p=path();assert.equal(run('set local role service_role;'+row(p)+`delete from public.media_r2_copy where path='${p}';select count(*) from public.media_r2_copy where path='${p}';`).trim(),'0');});

test('service grants are exactly SELECT INSERT DELETE',()=>{assert.equal(run("select string_agg(privilege_type,',' order by privilege_type) from information_schema.role_table_grants where table_schema='public' and table_name='media_r2_copy' and grantee='service_role';").trim(),'DELETE,INSERT,SELECT');});
for(const avatar of [false,true])test('overwrite retirement preserves owner INSERT SELECT DELETE for '+(avatar?'avatar':'meal')+' object',()=>{
 const owner=randomUUID(),other=randomUUID(),name=avatar?owner+'/avatar/'+randomUUID()+'/96.webp':owner+'/'+randomUUID()+'/0.jpg';
 // The disposable storage schema grants only service access by default. Grant
 // the client API surface inside this rolled-back transaction to exercise RLS.
 run(`grant usage on schema storage to authenticated;
 grant select,insert,update,delete on storage.objects to authenticated;
 set local role authenticated;
 select set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated"}',true);
 insert into storage.objects(bucket_id,name,metadata)values('media','${name}','{"size":10}');
 do $$declare n int;begin
  if (select count(*) from storage.objects where bucket_id='media' and name='${name}')<>1 then raise exception 'Owner cannot read';end if;
  update storage.objects set metadata='{"size":20}' where bucket_id='media' and name='${name}';get diagnostics n=row_count;
  if n<>0 then raise exception 'Owner overwrite is still allowed';end if;
  if (select metadata->>'size' from storage.objects where bucket_id='media' and name='${name}')<>'10' then raise exception 'Denied overwrite changed bytes metadata';end if;
  insert into storage.objects(bucket_id,name,metadata)values('media','${name}.new','{"size":11}');
  if not exists(select 1 from storage.objects where bucket_id='media' and name='${name}.new') then raise exception 'New path INSERT after overwrite refusal failed';end if;
  perform set_config('request.jwt.claims','{"sub":"${other}","role":"authenticated"}',true);
  if exists(select 1 from storage.objects where bucket_id='media' and name='${name}') then raise exception 'Other owner read object';end if;
  update storage.objects set metadata='{"size":30}' where bucket_id='media' and name='${name}';get diagnostics n=row_count;
  if n<>0 then raise exception 'Other owner updated object';end if;
  delete from storage.objects where bucket_id='media' and name='${name}';get diagnostics n=row_count;
  if n<>0 then raise exception 'Other owner deleted object';end if;
  perform set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated"}',true);
  delete from storage.objects where bucket_id='media' and name='${name}';get diagnostics n=row_count;
  if n<>1 then raise exception 'Owner delete refused';end if;
 end$$;`);
});

test('the unused certificate batch lookup is removed',()=>{
 assert.equal(run("select to_regprocedure('public.read_media_r2_copies(text[])') is null;").trim(),'t');
});
