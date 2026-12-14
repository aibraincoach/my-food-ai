// #1486 operator entrypoint: copy the planned media objects to R2 and certify them.
//   node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx \
//     scripts/r2-backfill.mts <inventory.json from r2-inventory.mjs> <private journal dir> [--dry-run]
// One process, one object at a time; it stops at the first chunk that does not
// complete. A rerun reconciles. The journal (journal.jsonl, mode 600) records
// started/certified/failed per object with its code; it is an audit record.
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createAdminClient} from '../src/lib/supabase/admin';
import {serviceMediaStore} from '../src/lib/media/store/supabase-server';
import {configuredR2MediaStore} from '../src/lib/media/store/write-server';
import {referencedPathsSql} from './lib/r2-references.mjs';
import {psqlRead} from './lib/psql-read.mjs';
import {r2CopyCatalog} from './lib/r2-backfill-executor';
import {sourceMetadata, fsyncJournal, runBackfill, type StoredObject} from './lib/r2-backfill-operator';

const OBJECTS_SQL = `select coalesce(json_agg(json_build_object('path', name, 'version', version,
  'size', metadata->>'size', 'mimetype', metadata->>'mimetype', 'cacheControl', metadata->>'cacheControl')), '[]'::json)
from storage.objects where bucket_id = 'media' and name in (select jsonb_array_elements_text(:'paths'::jsonb));`;
const referenced = async (paths: readonly string[]): Promise<string[]> =>
  psqlRead(referencedPathsSql(), {variables: {paths: JSON.stringify(paths)}}).trim().split('\n').filter(Boolean);
const readObjects = async (paths: readonly string[]): Promise<StoredObject[]> =>
  JSON.parse(psqlRead(OBJECTS_SQL, {variables: {paths: JSON.stringify(paths)}}));

async function main() {
  const [inventory, journalDir, flag] = process.argv.slice(2);
  assert.ok(inventory && journalDir && (flag === undefined || flag === '--dry-run'), 'Usage: scripts/r2-backfill.mts <inventory.json> <journal dir> [--dry-run]');
  const {chunks} = JSON.parse(readFileSync(inventory, 'utf8')) as {chunks: {paths: string[]; bytes: number}[]};
  assert.ok(Array.isArray(chunks), 'Inventory has no chunks');
  const paths = chunks.flatMap(chunk => chunk.paths);
  if (flag === '--dry-run') {
    // Reads only: the live rows for every planned path and their cache mapping.
    const rows: StoredObject[] = [];
    for (let i = 0; i < paths.length; i += 200) rows.push(...await readObjects(paths.slice(i, i + 200)));
    const live = new Set(rows.map(row => row.path));
    const unsupported = rows.filter(row => { try { sourceMetadata(row); return false; } catch { return true; } });
    console.log(JSON.stringify({mode: 'dry-run', chunks: chunks.length, planned: paths.length,
      plannedBytes: chunks.reduce((sum, chunk) => sum + chunk.bytes, 0), missingNow: paths.filter(path => !live.has(path)).length,
      unsupportedMetadata: unsupported.length, writes: 0}));
    return;
  }
  assert.equal(psqlRead("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('media_owner_update','media_avatar_update');").trim(),'0','Primary overwrite policies must retire before backfill');
  mkdirSync(journalDir, {recursive: true, mode: 0o700});
  const db = createAdminClient(), key = process.env.SUPABASE_SECRET_KEY!;
  const source = serviceMediaStore(db, {origin: process.env.NEXT_PUBLIC_SUPABASE_URL!, headers: {apikey: key, Authorization: 'Bearer ' + key}});
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort(new Error(signal)));
  const result = await runBackfill(chunks, {read: readObjects, referenced, source, destination: await configuredR2MediaStore(),
    catalog: r2CopyCatalog(db), record: fsyncJournal(join(journalDir, 'journal.jsonl')), signal: controller.signal,
    log: report => console.log(JSON.stringify(report))});
  const certified = result.reports.reduce((sum, report) => sum + report.certified, 0);
  const skipped = result.reports.reduce((sum, report) => sum + report.skipped.length, 0);
  console.log(JSON.stringify({mode: 'copy', complete: result.complete, planned: paths.length, certifiedThisRun: certified, skippedSourceGone: skipped,
    cacheControlDiffered: result.reports.reduce((n,r)=>n+(r.cacheControlDiffered??0),0), chunksRun: result.reports.length, failure: result.reports.at(-1)?.failure ?? null}));
  if (!result.complete) process.exitCode = 1;
}

await main();
