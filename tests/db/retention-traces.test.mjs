import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// Traces are diagnostic only: all calls older than 30 days expire, including prior exceptions.
const OWNER = '(select id from public.profiles order by id limit 1)';
const SETUP = `
insert into public.posts(id,user_id,caption,status,eaten_at,identify_model,identify_host) values
 ('00000000-0000-0000-0000-0000000000b1',${OWNER},'trace meal','ready',now()-interval '90 days','muse-spark-1.3','meta'),
 ('00000000-0000-0000-0000-0000000000b2',${OWNER},'old meal','ready',now()-interval '90 days',null,null);
insert into public.post_items(id,post_id,name) values
 ('40000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b1','Rice'),
 ('40000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000b2','Rice');
update public.post_items set superseded_at=now() where id='40000000-0000-0000-0000-000000000002';
insert into public.item_nutrition(post_item_id,source_ref,micronutrients) values
 ('40000000-0000-0000-0000-000000000001','12345','[]'),('40000000-0000-0000-0000-000000000002','12345','[]');
insert into public.model_calls(id,post_id,kind,started_at,duration_ms,fdc_id,error,host) values
 ('50000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b1','fdc',now()-interval '50 days',1,12345,null,'meta'),          -- delete: no working-data exception
 ('50000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000b1','fdc',now()-interval '50 days',1,999,null,'meta'),            -- delete: another record
 ('50000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000b1','fdc',now()-interval '50 days',1,12345,'timeout','meta'),     -- delete: failed call
 ('50000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-0000000000b1','fdc',now()-interval '29 days',1,999,null,'meta'),            -- keep: younger than 30 days
 ('50000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-0000000000b1','spark_identify',now()-interval '50 days',1,null,'503','baseten'), -- delete: fallback is now a meal fact
 ('50000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-0000000000b1','spark_identify',now()-interval '50 days',1,null,null,'meta'),  -- delete
 ('50000000-0000-0000-0000-000000000007',null,'sam',now()-interval '50 days',1,null,null,'meta'),                                              -- delete: no meal
 ('50000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-0000000000b2','fdc',now()-interval '50 days',1,12345,null,'meta'),           -- delete: food superseded
 ('50000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-0000000000b1','spark_identify',now()-interval '50 days',1,null,'legacy failure',null); -- delete: unknown host is not a baseten keeper
`;
const localDb = () => { assert.equal(process.env.MFA_TEST_DISPOSABLE, '1'); const db = process.env.SUPABASE_DB_URL; assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(db).hostname)); return db; };
const psql = sql => { const result = spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '--dbname', localDb()], { input: sql, encoding: 'utf8', timeout: 60000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
const CLEANUP = `delete from public.model_calls where id::text like '50000000-0000-0000-0000-%';
 delete from public.posts where id::text like '00000000-0000-0000-0000-0000000000b%';
 delete from public.retention_summary where table_name='model_calls' and day < current_date - 44;`;

test('trace retention uses plain 30-day age, including formerly protected decisions, in counted batches', { timeout: 60000 }, async () => {
  assert.ok(process.env.SUPABASE_DB_URL, 'SUPABASE_DB_URL is required');
  try {
    psql(`begin;\n${SETUP}\ncommit;`);
    const lines=psql('select rule,kind,would_delete from public.retention_traces_dry_run();').split('\n').map(line=>line.replaceAll('|','\t'));
    assert.ok(lines.some(line => /older_30d\tfdc\t[0-9]+$/.test(line)));
    assert.equal(psql(`select count(*) from public.model_calls where id::text like '50000000-0000-0000-0000-%'`), '9');
    const result={deleted:0};for(let i=0;i<5;i++)result.deleted+=Number(psql('select public.retention_traces_batch(2);'));
    assert.equal(result.deleted, 8);
    assert.equal(psql(`select string_agg(right(id::text,1), ',' order by id) from public.model_calls where id::text like '50000000-0000-0000-0000-%'`), '4');
    assert.equal(psql(`select coalesce(sum(deleted),0) from public.retention_summary where table_name='model_calls' and day < current_date - 44`), '8');
  } finally { psql(CLEANUP); }
});
