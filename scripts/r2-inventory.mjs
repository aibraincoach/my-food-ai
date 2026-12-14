import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {BACKFILL_BYTE_LIMIT, BACKFILL_MAX_OBJECT_BYTES, BACKFILL_OBJECT_LIMIT} from './lib/r2-backfill-limits.mjs';

/** Plans the R2 copy from one read-only snapshot. Only referenced objects are
 * copied (plan step 3: "Unreferenced is reported, not copied"), and not those of
 * meals deleted more than 30 days ago, which can no longer be restored. Every
 * other object is counted by class in `classes` and in `notCopied`.
 * The snapshot holds at most 25,000 objects (the SQL reads 25,001 to tell a
 * full bucket from a complete one); past that the dry run stops rather than
 * plan from a partial list, and needs paging. */
export function planInventory(snapshot, frozenAt) {
  assert.ok(Array.isArray(snapshot.objects) && snapshot.objects.length <= 25000, 'Incomplete inventory');
  const cutoff = frozenAt === undefined ? null : Date.parse(frozenAt);
  assert.ok(cutoff === null || Number.isFinite(cutoff), 'Invalid freeze time');
  const summary = {objects: 0, bytes: 0, referenced: 0, unknown: 0, oversized: 0, zero: 0, invalidSize: 0,
    updatedAfterFreeze: cutoff === null ? null : 0, chunks: 0, plannedObjects: 0, plannedBytes: 0, notCopied: 0};
  const classes = {};
  const chunks = [];
  let current;
  for (const row of snapshot.objects) {
    assert.ok(Number.isFinite(Date.parse(row.updatedAt)), 'Missing object modification time');
    assert.ok(typeof row.class === 'string' && row.class.length, 'Missing object classification');
    const totals = classes[row.class] ??= {objects: 0, bytes: 0};
    totals.objects++;
    summary.objects++;
    if (cutoff !== null && Date.parse(row.updatedAt) > cutoff) summary.updatedAfterFreeze++;
    if (row.references.length) summary.referenced++;
    else summary.unknown++;
    const bytes = row.bytes === null ? NaN : Number(row.bytes);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || !/^\d+$/.test(row.bytes)) {
      summary.invalidSize++;
      summary.notCopied++;
      continue;
    }
    summary.bytes += bytes;
    totals.bytes += bytes;
    if (bytes === 0) summary.zero++;
    if (bytes > BACKFILL_MAX_OBJECT_BYTES) summary.oversized++;
    if (!row.references.length || row.class === 'expired_meal' || bytes === 0 || bytes > BACKFILL_MAX_OBJECT_BYTES) {
      summary.notCopied++;
      continue;
    }
    if (!current || current.paths.length === BACKFILL_OBJECT_LIMIT || current.bytes + bytes > BACKFILL_BYTE_LIMIT) {
      current = {paths: [], bytes: 0};
      chunks.push(current);
    }
    current.paths.push(row.path);
    current.bytes += bytes;
    summary.plannedObjects++;
    summary.plannedBytes += bytes;
  }
  summary.chunks = chunks.length;
  return {summary, classes, chunks};
}

function main() {
  const [output, frozenAt] = process.argv.slice(2);
  assert.ok(output, 'Usage: node --env-file=<local-env> scripts/r2-inventory.mjs <private-output.json> [freeze-time]');
  const db = new URL(process.env.SUPABASE_DB_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol), 'Expected a PostgreSQL connection URL');
  const sql = readFileSync(new URL('./r2-inventory.sql', import.meta.url), 'utf8');
  const env = {
    PATH: process.env.PATH,
    PGHOST: db.hostname,
    PGPORT: db.port || '5432',
    PGDATABASE: decodeURIComponent(db.pathname.slice(1)),
    PGUSER: decodeURIComponent(db.username),
    PGPASSWORD: decodeURIComponent(db.password),
    PGSSLMODE: db.searchParams.get('sslmode') || 'require',
    PGCONNECT_TIMEOUT: '5',
  };
  let raw;
  try {
    raw = execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
      env, input: sql, timeout: 15000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    // The code (ENOENT, ETIMEDOUT, ENOBUFS) or exit status, never psql's stderr.
    throw new Error(`Read-only inventory failed (${error.code ? `psql ${error.code}` : `psql exit ${error.status ?? 'unavailable'}`})`);
  }
  const snapshot = JSON.parse(raw);
  const {summary, classes, chunks} = planInventory(snapshot, frozenAt);
  writeFileSync(output, JSON.stringify({snapshot, chunks}), {mode: 0o600, flag: 'wx'});
  console.log(JSON.stringify({mode:'read-only', capturedAt:snapshot.capturedAt, overwritePolicies:snapshot.overwritePolicies,
    ...summary, classes, certificatesIssued:0, writes:0}));
}

if (process.argv[1] && import.meta.filename === process.argv[1]) main();
