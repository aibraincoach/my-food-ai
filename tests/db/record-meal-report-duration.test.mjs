import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { connection } from './sharing-helpers.mjs';

test('record_meal_report leaves analysis_duration_ms null without a finished analyze job', () => {
  const source = readFileSync(new URL('../fixtures/1597-meal-report-old-meal-no-job.sql', import.meta.url), 'utf8');
  execFileSync('/usr/pgsql-17/bin/psql', ['-XqAt', '--dbname', connection(), '-v', 'ON_ERROR_STOP=1'], {
    input: source,
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 1024 * 1024,
  });
});