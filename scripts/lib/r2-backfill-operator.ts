import 'server-only';
import {createHash} from 'node:crypto';
import {closeSync, fsyncSync, openSync, writeSync} from 'node:fs';
import type {MediaStore} from '../../src/lib/media/store/types';
import {BACKFILL_MAX_OBJECT_BYTES} from './r2-backfill-limits.mjs';
import {BackfillRefusal, executeR2CopyBatch, type CopyCatalog, type CopyEntry, type CopyOutcome} from './r2-backfill-executor';

/** One storage.objects row as the operator reads it, live, at copy time. */
export type StoredObject = {path: string; version: string; size: string | null; mimetype: string | null; cacheControl: string | null};
export type ReadObjects = (paths: readonly string[]) => Promise<StoredObject[]>;

/** Supabase stores the SDK's cacheControl as 'max-age=N'; uploads without one
 * show 'no-cache'. The R2 copy keeps the max-age and, like the live dual-write
 * mirror of an original, carries none for 'no-cache'. Anything else is refused
 * rather than translated. */
export function copyCacheControl(stored: string | null): string | undefined {
  if (stored === null || stored === 'no-cache') return undefined;
  const age = /^max-age=(\d{1,10})$/.exec(stored)?.[1];
  if (!age) throw new BackfillRefusal('unsupported-source-cache-control');
  return age;
}

/** Builds the executor's entry from the live row and one full read of the
 * source bytes (the executor re-reads and must see the same SHA-256). */
export async function describeSource(source: Pick<MediaStore, 'download'>, row: StoredObject, signal: AbortSignal): Promise<CopyEntry> {
  const bytes = row.size !== null && /^\d+$/.test(row.size) ? Number(row.size) : NaN;
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > BACKFILL_MAX_OBJECT_BYTES) throw new BackfillRefusal('unsupported-object-size');
  if (!row.mimetype) throw new BackfillRefusal('unsupported-source-metadata');
  const read = await source.download(row.path, {maxBytes: bytes, signal});
  if (read.error) throw new BackfillRefusal(read.error.kind === 'missing' ? 'source-missing' : 'source-read-failed');
  const body = new Uint8Array(await read.data.arrayBuffer());
  if (body.byteLength !== bytes) throw new BackfillRefusal('source-size-changed');
  const cacheControl = copyCacheControl(row.cacheControl);
  return {path: row.path, bytes, sha256: createHash('sha256').update(body).digest('hex'), generation: row.version,
    contentType: row.mimetype, ...(cacheControl === undefined ? {} : {cacheControl})};
}

/** The executor's immutability fence: the live row must still be the exact
 * object (version, size, type, cache) the entry was built from. */
export function versionFence(read: ReadObjects) {
  return async (entry: CopyEntry, signal: AbortSignal) => {
    signal.throwIfAborted();
    const [row] = await read([entry.path]);
    if (!row || row.version !== entry.generation || row.size !== String(entry.bytes) || row.mimetype !== entry.contentType
      || copyCacheControl(row.cacheControl) !== entry.cacheControl) throw new BackfillRefusal('source-generation-changed');
  };
}

/** Appends one JSON line per outcome and fsyncs it before the copy goes on. */
export function fsyncJournal(file: string) {
  return async (outcome: CopyOutcome & Record<string, unknown>) => {
    const fd = openSync(file, 'a', 0o600);
    try { writeSync(fd, JSON.stringify({...outcome, at: new Date().toISOString()}) + '\n'); fsyncSync(fd); }
    finally { closeSync(fd); }
  };
}

export type ChunkReport = {chunk: number; planned: number; certified: number; failed: string[]; failure?: string};

/** Runs the planned chunks one after another, one object at a time. A chunk
 * that does not complete stops the run: no automatic retry. A rerun
 * reconciles: the executor re-verifies bytes and existing certificates. */
export async function runBackfill(chunks: readonly {paths: string[]}[], deps: {
  read: ReadObjects; source: MediaStore; destination: MediaStore; catalog: CopyCatalog;
  record(outcome: CopyOutcome & Record<string, unknown>): Promise<void>; signal: AbortSignal; log?(report: ChunkReport): void;
}): Promise<{complete: boolean; reports: ChunkReport[]}> {
  const reports: ChunkReport[] = [];
  for (const [index, chunk] of chunks.entries()) {
    deps.signal.throwIfAborted();
    const rows = new Map((await deps.read(chunk.paths)).map(row => [row.path, row]));
    const entries: CopyEntry[] = [];
    let described: string | undefined;
    for (const path of chunk.paths) {
      const row = rows.get(path);
      try {
        if (!row) throw new BackfillRefusal('source-missing');
        entries.push(await describeSource(deps.source, row, deps.signal));
      } catch (error) {
        described = error instanceof BackfillRefusal ? error.code : 'describe-failed';
        await deps.record({path, state: 'failed', code: described});
        break;
      }
    }
    const report: ChunkReport = {chunk: index, planned: chunk.paths.length, certified: 0, failed: []};
    if (described) {
      report.failure = described; report.failed = chunk.paths.slice(entries.length);
    } else {
      const result = await executeR2CopyBatch(entries, {source: deps.source, destination: deps.destination, catalog: deps.catalog,
        fence: versionFence(deps.read), record: deps.record, signal: deps.signal});
      report.certified = result.certified; report.failed = result.remaining;
      if (!result.complete) report.failure = result.failure;
    }
    reports.push(report); deps.log?.(report);
    if (report.failure) return {complete: false, reports};
  }
  return {complete: true, reports};
}
