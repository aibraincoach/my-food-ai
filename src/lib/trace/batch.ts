import {abortSignals} from '@/lib/cancellation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { traceContext } from './context';
import { TRACE_WRITE_TIMEOUT_MS } from './record';

export async function flushJobTraces(admin: SupabaseClient): Promise<void> {
  const store = traceContext.getStore();
  if (!store?.traceRows?.length) return;
  // A failed batch is reported once, never retried in a different payload shape.
  const rows = store.traceRows.splice(0);
  let code: string | null = null;
  try {
    const result = await admin.from('model_calls').insert(rows).abortSignal(abortSignals.timeout(TRACE_WRITE_TIMEOUT_MS));
    if (result.error) code = result.error.code ?? 'unknown';
  } catch { code = 'transport'; }
  if (code === null) return;
  store.traceFailure = 'Model trace batch could not be stored: ' + code + '.';
  console.error(store.traceFailure);
  try {
    const result = await admin.from('jobs').update({error:store.traceFailure}).eq('id',store.jobId!).eq('status','running').abortSignal(abortSignals.timeout(TRACE_WRITE_TIMEOUT_MS));
    if (result.error) console.error('Trace failure could not be recorded in the job state.');
  } catch { console.error('Trace failure could not be recorded in the job state.'); }
}

export async function withJobTraces<T>(admin: SupabaseClient, job: {id:string;post_id:string|null;error:string|null}, run: () => Promise<T>): Promise<T> {
  return traceContext.run({...traceContext.getStore(), postId:job.post_id, jobId:job.id, traceRows:[]}, async () => {
    job.error = null;
    try { return await run(); }
    finally { await flushJobTraces(admin); job.error = traceContext.getStore()?.traceFailure ?? null; }
  });
}
