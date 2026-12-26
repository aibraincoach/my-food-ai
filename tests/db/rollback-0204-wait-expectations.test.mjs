// Run on disposable stack with 0204 already applied: TEST_SQL_DATABASE_URL=... MFA_TEST_DISPOSABLE=1 node --test tests/db/rollback-0204-wait-expectations.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connection, run, runCommitted } from './sharing-helpers.mjs';

const stripTxn = (sql) => sql.replace(/^begin;\s*/m, '').replace(/\s*notify pgrst[^;]*;\s*/gi, '').replace(/\s*commit;\s*$/m, '');
const migration = stripTxn(readFileSync(new URL('../../supabase/migrations/0204_wait_expectations.sql', import.meta.url), 'utf8'));
const rollback = stripTxn(readFileSync(new URL('../../supabase/rollbacks/0204_wait_expectations.down.sql', import.meta.url), 'utf8'));

const NAMES = ['save_revision_feedback', 'admin_read_reports', 'record_meal_report', 'meal_wait_stats', 'admin_feedback_totals', 'admin_report_lists'];

function writerDigest() {
  assert.ok(connection());
  const rows = run(
    `select p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname = any('{${NAMES.join(',')}}'::text[]) order by p.proname, p.oid;`,
  ).trim();
  return createHash('sha256').update(rows).digest('hex');
}

test('0204 undo restores pre-0204 writers, then 0204 reapplies cleanly', { skip: !process.env.TEST_SQL_DATABASE_URL }, () => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  const at0204 = writerDigest();
  runCommitted(rollback);
  const afterDown = writerDigest();
  assert.notEqual(at0204, afterDown);
  assert.equal(run(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='meal_wait_stats';`).trim(), '0');
  runCommitted(migration);
  assert.equal(writerDigest(), at0204);
});