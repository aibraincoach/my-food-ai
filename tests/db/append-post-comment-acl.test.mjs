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

test('append_post_comment overloads are not executable by authenticated', () => {
  const out = sql(`select
    has_function_privilege('authenticated','public.append_post_comment(uuid,uuid,text,uuid)','execute'),
    has_function_privilege('authenticated','public.append_post_comment(uuid,uuid,text)','execute'),
    has_function_privilege('service_role','public.append_post_comment(uuid,uuid,text,uuid)','execute'),
    has_function_privilege('service_role','public.append_post_comment(uuid,uuid,text)','execute');`);
  assert.equal(out, 'f|f|t|t', out);
});