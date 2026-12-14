import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// #1689 operator: `status` prints counts only (read-only). `start` queues the
// first backfill chunk (see the skip note below); the worker then runs one paced chunk at a time.
// Nobody looks at photos: neither command reads a path, caption or image.
const STATUS = `begin read only;set local statement_timeout='5s';
select json_build_object('counts',public.photo_screen_backfill_counts(),
 'last',(select payload->'result' from public.jobs where kind='photo_screen_backfill' and payload ? 'result'
  order by finished_at desc nulls first,created_at desc limit 1));
rollback;`;
// A new run skips the photos the last run could not screen (a missing or
// unreadable object fails every time), so it moves past them instead of
// stopping on them again. --retry-failed starts with an empty skip list.
// The newest result that has a skip list: a stale-closed job's result
// ({stale:true}) has none and must not wipe the list.
export const LAST_SKIP = `(select payload->'result'->'skip' from public.jobs where kind='photo_screen_backfill'
  and jsonb_typeof(payload->'result'->'skip')='array'
  order by finished_at desc nulls first,created_at desc limit 1)`;
const start = progress => `begin;set local statement_timeout='5s';set local lock_timeout='1s';
select json_build_object('queued',public.enqueue_photo_screen_backfill(null,${progress},true,0));
commit;`;

function psql(sql, readOnly) {
  let db;
  try { db=new URL(process.env.SUPABASE_DB_URL); } catch { throw Error('Missing database configuration'); }
  if (!['postgres:','postgresql:'].includes(db.protocol)) throw Error('Expected a Postgres database URL');
  const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{
    env:{PATH:process.env.PATH,PGHOST:db.hostname,PGPORT:db.port==='6543'?'5432':db.port||'5432',PGUSER:decodeURIComponent(db.username),
      PGPASSWORD:decodeURIComponent(db.password),PGDATABASE:db.pathname.slice(1),PGSSLMODE:process.env.PGSSLMODE??'require',
      PGCONNECT_TIMEOUT:'5',PGAPPNAME:'mfa-photo-screen-backfill',...(readOnly?{PGOPTIONS:'-c default_transaction_read_only=on'}:{})},
    input:sql,encoding:'utf8',timeout:15000,killSignal:'SIGKILL',maxBuffer:16384,
  });
  if (result.status!==0) throw Error('Backfill database call failed');
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
}

const USAGE='Usage: photo-screen-backfill.mjs status | start [--retry-failed]';
export function run(command, call=psql, options=[]) {
  if (command==='status'&&!options.length) {
    const status=call(STATUS,true);
    // A plain start carries the full list and stops again at the first new failure.
    if (status?.last?.stopped==='too_many_failed_photos')
      status.next='The skip list is full (200 photos). A plain start stops again at the first new failure: run start --retry-failed to begin with an empty list.';
    return status;
  }
  if (command==='start'&&!options.length) return call(start(`jsonb_build_object('skip',coalesce(${LAST_SKIP},'[]'::jsonb))`),false);
  if (command==='start'&&options.length===1&&options[0]==='--retry-failed') return call(start(`'{}'::jsonb`),false);
  throw Error(USAGE);
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(run(process.argv[2],psql,process.argv.slice(3)))); }
  catch (error) { console.error(error instanceof Error?error.message:'Backfill command failed'); process.exitCode=1; }
}
