import {createAdminClient} from '@/lib/supabase/admin';
import type {SchemaFacts} from './schema';

// Limits and one shared cancellation signal bound all three service reads.
// No row content, counts, IDs, migration names or backend errors leave this seam.
export async function readSchemaFacts(expected: readonly string[],signal: AbortSignal,now=Date.now()): Promise<SchemaFacts> {
  const db=createAdminClient(signal),until=new Date(now).toISOString(),since=new Date(now-6*60*60*1000).toISOString();
  const [ledger,jobs,traces]=await Promise.all([
    db.from('schema_ledger').select('version').in('version',[...expected]).limit(expected.length).abortSignal(signal),
    db.from('jobs').select('id').eq('status','finished').in('kind',['analyze','correct']).gte('finished_at',since).lte('finished_at',until).limit(1).abortSignal(signal),
    db.from('model_calls').select('id').gte('started_at',since).lte('started_at',until).limit(1).abortSignal(signal),
  ]);
  return {
    versions:ledger.error||!Array.isArray(ledger.data)||ledger.data.some(row=>typeof row.version!=='string')?null:ledger.data.map(row=>row.version as string),
    finishedJob:jobs.error||!Array.isArray(jobs.data)?null:jobs.data.length>0,
    traceRow:traces.error||!Array.isArray(traces.data)?null:traces.data.length>0,
  };
}
