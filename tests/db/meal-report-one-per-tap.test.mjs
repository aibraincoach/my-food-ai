import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { connection } from './sharing-helpers.mjs';

test('meal report one per tap native transaction (ONE-PER-TAP.UNRUN.sql)', () => {
  assert.ok(process.env.SUPABASE_DB_URL, 'SUPABASE_DB_URL required');
  const source = readFileSync(
    new URL('../../docs/1597-wait-expectations/ONE-PER-TAP.UNRUN.sql', import.meta.url),
    'utf8',
  );
  execFileSync('/usr/pgsql-17/bin/psql', ['-XqAt', '--dbname', connection(), '-v', 'ON_ERROR_STOP=1'], {
    input: source,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 1024 * 1024,
  });
});