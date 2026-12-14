import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

/** One read-only psql call against SUPABASE_DB_URL: the inventory and the
 * backfill operator share it. Errors carry only the code or exit status,
 * never psql's stderr (it can echo connection details). */
export function psqlRead(sql, {variables = {}, timeout = 15000, maxBuffer = 16 * 1024 * 1024, execute = execFileSync} = {}) {
  const db = new URL(process.env.SUPABASE_DB_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol), 'Expected a PostgreSQL connection URL');
  const env = {
    PATH: process.env.PATH,
    PGHOST: db.hostname,
    PGPORT: db.port || '5432',
    PGDATABASE: decodeURIComponent(db.pathname.slice(1)),
    PGUSER: decodeURIComponent(db.username),
    PGPASSWORD: decodeURIComponent(db.password),
    PGSSLMODE: db.searchParams.get('sslmode') || 'require',
    PGCONNECT_TIMEOUT: '5',
    PGOPTIONS: '-c default_transaction_read_only=on',
  };
  const args = ['-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1'];
  for (const [name, value] of Object.entries(variables)) args.push('-v', `${name}=${value}`);
  try {
    return execute('psql', [...args, '-f', '-'], {env, input: sql, timeout, maxBuffer, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']});
  } catch (error) {
    throw new Error(`Read-only query failed (${error.code ? `psql ${error.code}` : `psql exit ${error.status ?? 'unavailable'}`})`);
  }
}
