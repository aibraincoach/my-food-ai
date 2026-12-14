import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
import {claimJob} from '../../src/lib/queue/claim.ts';
import cleanupModule from '../../src/lib/worker/jobs/media_cleanup.ts';
const cleanup=typeof cleanupModule==='function'?cleanupModule:cleanupModule.default;
test('the actual queued and claimed staging-sweep row runs through the media handler',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const key of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env[key]).hostname));
 const admin=createAdminClient(),prior=process.env.MEDIA_WRITE_MODE;let id;process.env.MEDIA_WRITE_MODE='dual';
 try{
  const pending=await admin.from('jobs').select('id').in('status',['queued','running']);assert.equal(pending.error,null);assert.deepEqual(pending.data,[],'isolated test stack has no unrelated work');
  assert.equal((await admin.rpc('queue_r2_primary_sweep')).error,null);
  const queued=await admin.from('jobs').select('*').eq('kind','media_cleanup').eq('payload->>r2_primary_sweep','true').single();assert.equal(queued.error,null);id=queued.data.id;
  const claimed=await claimJob(admin);assert.equal(claimed.id,id);assert.equal(claimed.payload.r2_primary_sweep,true);assert.equal(claimed.payload.post_ownership,true);
  const stored=await admin.from('jobs').select('*').eq('id',id).single();assert.equal(stored.error,null);assert.deepEqual(stored.data.payload,claimed.payload);assert.equal(stored.data.status,'running');
  await cleanup(admin,stored.data);
 }finally{
  if(id)assert.equal((await admin.from('jobs').delete().eq('id',id)).error,null);
  if(prior===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=prior;
 }
});
