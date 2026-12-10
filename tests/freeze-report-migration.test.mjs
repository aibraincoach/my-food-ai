import test from 'node:test';import assert from 'node:assert/strict';
import {effectiveFunctions} from './fixtures/sql-functions.mjs';
import {VALUES} from '../src/lib/diagnostics/schema.ts';
test('direct-insert database whitelist stays aligned with endpoint and recorder',()=>{
 const sql=effectiveFunctions(new URL('../supabase/migrations/',import.meta.url).pathname).get('freeze_report_events_valid(jsonb)').sql;
 const whitelist=sql.match(/allowed constant jsonb := '([^']+)'::jsonb/);assert.ok(whitelist);
 assert.deepEqual(JSON.parse(whitelist[1]),VALUES);
});
