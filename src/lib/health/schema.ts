import {abortSignals} from '@/lib/cancellation';

export type SchemaFacts = {versions: string[] | null; finishedJob: boolean | null; traceRow: boolean | null};
export type SchemaHealth = {ok: boolean; traces: 'ok' | 'stale'};
const unavailable = (): SchemaHealth => ({ok:false,traces:'stale'});
export function schemaHealth(expected: readonly string[], facts: SchemaFacts): SchemaHealth {
  if (!Array.isArray(facts.versions) || facts.versions.some(v=>typeof v!=='string') || typeof facts.finishedJob!=='boolean' || typeof facts.traceRow!=='boolean') return unavailable();
  const versions=new Set(facts.versions);
  return {ok:expected.every(version=>versions.has(version)),traces:facts.finishedJob&&!facts.traceRow?'stale':'ok'};
}

// One bounded shared read per minute in each warm server instance, including
// failures and concurrent requests. No request can force a fresh uncached read.
export function createSchemaProbe(
  read: (signal: AbortSignal) => Promise<SchemaFacts>,
  expected: readonly string[],
  now: () => number = Date.now,
  scope: () => ReturnType<typeof abortSignals.scope> = () => abortSignals.scope([],3000),
) {
  let cached: Promise<SchemaHealth> | undefined;
  let expires=0;
  return (): Promise<SchemaHealth> => {
    if (cached && now()<expires) return cached;
    expires=Number.POSITIVE_INFINITY;
    cached=(async()=>{
      const deadline=scope();
      let listener: (()=>void) | undefined;
      try {
        const timedOut=new Promise<SchemaHealth>(resolve=>{
          listener=()=>resolve(unavailable());
          if(deadline.signal.aborted)listener();
          else deadline.signal.addEventListener('abort',listener,{once:true});
        });
        const result=await Promise.race([Promise.resolve().then(()=>read(deadline.signal)).then(facts=>schemaHealth(expected,facts)),timedOut]);
        return result;
      } catch {return unavailable();}
      finally {
        if(listener)deadline.signal.removeEventListener('abort',listener);
        deadline.abort();
        deadline.dispose();
        expires=now()+60_000;
      }
    })();
    return cached;
  };
}
