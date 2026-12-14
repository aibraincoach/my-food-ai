import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {disposalTarget} from './lib/r2-disposal-target.mjs';
import {psqlRead} from './lib/psql-read.mjs';

const args=process.argv.slice(2);
assert.ok(args.length===3||args.length===4);
const [manifestFile,approvedSha,postId,flag]=args;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
assert.match(postId,uuid);
assert.ok(flag===undefined||flag==='--execute');
const target=disposalTarget(process.env);
const raw=readFileSync(manifestFile);
assert.equal(createHash('sha256').update(raw).digest('hex'),approvedSha,'Manifest SHA does not match approval');
const manifest=JSON.parse(raw);
const rows=manifest.rows.filter(row=>row.post_id===postId&&row.action==='rescreen-candidate'&&row.deleted_at===null);
assert.ok(rows.length>0&&rows.length<=8,'No approved live photos for this meal');
for(const row of rows){
 assert.match(row.media_id,uuid);
 assert.match(row.generation,uuid);
 assert.match(row.certificate.sha256,/^[a-f0-9]{64}$/);
 assert.ok(Number.isSafeInteger(row.certificate.bytes)&&row.certificate.bytes>0);
 assert.match(row.user_id,uuid);
 const prefix=row.user_id+'/'+postId+'/';
 assert.ok(row.storage_path.startsWith(prefix));
 assert.match(row.storage_path.slice(prefix.length),/^(?:photos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/)?(?:0|[1-9][0-9]*)[.]jpg$/);
}
assert.equal(new Set(rows.map(row=>row.media_id)).size,rows.length);
const items=JSON.stringify(rows.map(row=>({
 media_id:row.media_id,generation:row.generation,path:row.storage_path,sha256:row.certificate.sha256,bytes:row.certificate.bytes
})));
assert.ok(!items.includes('$repair$'));
const enqueue=flag==='--execute';
const result=enqueue?`insert into public.jobs(post_id,kind,status,priority,payload)
 select '${postId}','screen_recovery','queued',200,
 jsonb_build_object('photos',jsonb_agg(jsonb_build_object('media_id',media_id,'generation',generation,'sha256',sha256) order by media_id))
 from eligible having count(*)=(select count(*) from desired) returning id`:'select null::uuid id';
const sql=`with desired as materialized (
 select * from jsonb_to_recordset($repair$${items}$repair$::jsonb) as x(media_id uuid,generation uuid,path text,sha256 text,bytes bigint)
), eligible as materialized (
 select x.* from desired x join public.post_photo_screens s on s.media_id=x.media_id and s.generation=x.generation
 join public.post_media m on m.id=x.media_id and m.storage_path=x.path and m.kind='photo'
 join public.posts p on p.id=m.post_id and p.id='${postId}' and p.id=s.post_id
 join public.media_r2_copy c on c.path=x.path and c.sha256=x.sha256 and c.bytes=x.bytes
 where p.deleted_at is null and p.status in ('ready','failed')
 and not exists(select 1 from public.jobs j where j.id=p.active_job_id and j.status in ('queued','running'))
 and s.verdict='pending' and not s.released and s.source_sha256 is null and s.decided_at is null
 and not exists(select 1 from public.photo_screen_decisions d where d.post_id=p.id)
 and not exists(select 1 from public.jobs j where j.post_id=p.id and j.status in ('queued','running'))
), queued as (${result})
select json_build_object('postId','${postId}','jobId',(select id from queued),'eligible',(select count(*) from eligible),
 'skipped',(select count(*) from desired)-(select count(*) from eligible));`;
if(!enqueue){
 console.log(psqlRead(sql).trim());
}else{
 const response=await fetch(new URL('/api/health',target.healthOrigin),{cache:'no-store',signal:AbortSignal.timeout(10000)});
 assert.equal(response.ok,true,'Production health is not OK');
 const health=await response.json();
 assert.ok(health.media?.ok&&health.media.readMode==='r2'&&health.media.writeMode==='r2-only');
 const db=new URL(process.env.SUPABASE_DB_URL);
 const env={
  PATH:process.env.PATH,PGHOST:db.hostname,PGPORT:db.port||'5432',PGDATABASE:decodeURIComponent(db.pathname.slice(1)),
  PGUSER:decodeURIComponent(db.username),PGPASSWORD:decodeURIComponent(db.password),PGSSLMODE:db.searchParams.get('sslmode')||'require',PGCONNECT_TIMEOUT:'5'
 };
 try {
  const output=execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','-f','-'],{
   input:`begin isolation level serializable;
    set local lock_timeout='1s';set local statement_timeout='10s';
    select id from public.posts where id='${postId}' for update;
    ${sql}
   commit;`,env,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe']
  });
  console.log(output.trim().split('\n').at(-1));
 }catch(error){
  throw Error(`Could not confirm queue transaction (psql ${error.code??error.status??'unavailable'}). Read back before retrying.`);
 }
}
