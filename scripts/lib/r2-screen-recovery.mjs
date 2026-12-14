import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

export const PRE_SCREENING_CUTOFF = '2026-12-13T11:45:41Z';
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const digest = /^[a-f0-9]{64}$/;

export function screenRecoverySql(rows, apply) {
  assert.ok(rows.length > 0 && rows.length <= 32);
  const postId = rows[0].post_id;
  assert.match(postId, uuid);
  const unique = new Set();
  for (const row of rows) {
    assert.equal(row.post_id, postId);
    assert.match(row.media_id, uuid);
    assert.match(row.generation, uuid);
    assert.match(row.sha256, digest);
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes > 0);
    const [owner,post,filename,...rest]=row.storage_path.split('/');
    assert.equal(rest.length,0);
    assert.match(owner,uuid);
    assert.equal(post,postId);
    assert.match(filename,/^[0-9]+[.]jpg$/);
    assert.ok(!unique.has(row.media_id));
    unique.add(row.media_id);
  }
  const input = JSON.stringify(rows);
  assert.ok(!input.includes('$repair$'));
  const result = apply ? `delete from public.post_photo_screens s
    using eligible e where s.media_id=e.media_id and s.post_id=e.post_id and s.generation=e.generation
    returning s.media_id` : 'select media_id from eligible';

  return `with expected as materialized (
    select * from jsonb_to_recordset($repair$${input}$repair$::jsonb)
    as x(media_id uuid,post_id uuid,generation uuid,storage_path text,sha256 text,bytes bigint)
  ), eligible as materialized (
    select x.* from expected x
    join public.posts p on p.id=x.post_id
    join public.post_media m on m.id=x.media_id and m.post_id=x.post_id and m.storage_path=x.storage_path and m.kind='photo'
    join public.post_photo_screens s on s.media_id=x.media_id and s.post_id=x.post_id and s.generation=x.generation
    join public.media_r2_copy c on c.path=x.storage_path and c.bytes=x.bytes and c.sha256=x.sha256
    where s.verdict='pending' and not s.released and s.decided_at is null and s.source_sha256 is null
      and p.created_at<'${PRE_SCREENING_CUTOFF}'::timestamptz
      and exists(select 1 from public.jobs j where j.post_id=x.post_id and j.kind='analyze'
        and j.status='finished' and j.finished_at<'${PRE_SCREENING_CUTOFF}'::timestamptz)
      and not exists(select 1 from public.jobs j where j.post_id=x.post_id and j.status in ('queued','running'))
      and not exists(select 1 from public.post_photo_attachments a where (a.media_id=m.id or a.target_path=m.storage_path)
        and a.created_at>='${PRE_SCREENING_CUTOFF}'::timestamptz)
      and not exists(select 1 from public.photo_screen_decisions d where d.post_id=x.post_id or d.media_id=x.media_id)
  ), result as (${result})
  select json_build_object(
    'matched',coalesce((select json_agg(media_id order by media_id) from result),'[]'::json),
    'skipped',coalesce((select json_agg(media_id order by media_id) from expected where media_id not in (select media_id from result)),'[]'::json)
  );`;
}

export function applyScreenRecovery(rows, {execute=execFileSync}={}) {
  const sql=screenRecoverySql(rows,true);
  const post=rows[0].post_id;
  const db=new URL(process.env.SUPABASE_DB_URL);
  const env={
    PATH:process.env.PATH,PGHOST:db.hostname,PGPORT:db.port||'5432',PGDATABASE:decodeURIComponent(db.pathname.slice(1)),
    PGUSER:decodeURIComponent(db.username),PGPASSWORD:decodeURIComponent(db.password),PGSSLMODE:db.searchParams.get('sslmode')||'require',
    PGCONNECT_TIMEOUT:'5'
  };
  let output;
  try {
    output=execute('psql',['-XqAt','-v','ON_ERROR_STOP=1','-f','-'],{
      input:`begin isolation level serializable;
        set local lock_timeout='1s';
        set local statement_timeout='10s';
        select id from public.posts where id='${post}' for update;
        ${sql}
      commit;`,env,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe']
    });
  } catch (error) {
    throw new Error(`Screen recovery transaction stopped (psql ${error.code??error.status??'unavailable'}). Read back before retrying.`);
  }
  return JSON.parse(output.trim().split('\n').at(-1));
}
