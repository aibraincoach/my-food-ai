import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

const url = process.env.TEST_SQL_DATABASE_URL ?? process.env.SUPABASE_DB_URL;
function sql(text) {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname));
  const r = spawnSync('psql', ['-XqAt', '--dbname', url, '-v', 'ON_ERROR_STOP=1'], {input: text, encoding: 'utf8', timeout: 15000});
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('append_post_comment is exactly one 4-arg overload after 0195', () => {
  const out = sql(`select
    to_regprocedure('public.append_post_comment(uuid,uuid,text)') is null
    and to_regprocedure('public.append_post_comment(uuid,uuid,text,uuid)') is not null
    and (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='append_post_comment')=1;`);
  assert.equal(out, 't', out);
});

test('append_post_comment is not executable by authenticated', () => {
  const out = sql(`select
    has_function_privilege('authenticated','public.append_post_comment(uuid,uuid,text,uuid)','execute'),
    has_function_privilege('service_role','public.append_post_comment(uuid,uuid,text,uuid)','execute');`);
  assert.equal(out, 'f|t', out);
});