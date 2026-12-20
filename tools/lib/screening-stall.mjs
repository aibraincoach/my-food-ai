// On a stall, check worker claims and diagnose the affected jobs before requeueing.
// Never release held photos in bulk. Report counts and the recovery outcome.
// The current schema has no generation start time. Pending age is estimated from
// the newest post, original, or feed timestamp. A reset without a Storage
// update can look older, and a newer Storage write can make it look younger.
import {spawnSync} from 'node:child_process';

/** A failure whose message is ours and safe to log (no URL, password or psql output). */
export class CheckError extends Error {}
// Anything else logs only its class name, and only when that name is a plain
// identifier, so an operator still sees TypeError vs Error without a URL leaking.
export const safeMessage=error=>error instanceof CheckError?error.message
  :error instanceof Error&&/^[A-Za-z]{1,40}$/.test(error.name)?`Unexpected error (${error.name})`:'Unexpected error';

const minuteLimit = 10;
const query = `
begin read only;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
with pending as materialized (
  select s.post_id, greatest(p.created_at, original.updated_at, feed.updated_at) as estimated_since
  from public.post_photo_screens s
  join public.posts p on p.id=s.post_id
  join public.post_media m on m.id=s.media_id and m.post_id=p.id and m.kind='photo'
  left join storage.objects original on original.bucket_id='media' and original.name=m.storage_path
  left join storage.objects feed on feed.bucket_id='media' and feed.name=regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg','i')
  where s.verdict='pending' and not s.released and p.deleted_at is null
    -- A failed post with no queued or running analyze job will never be picked
    -- up, so its pending screens are not a stall. Nothing is released or decided.
    and not (p.status='failed' and not exists (
      select 1 from public.jobs j where j.post_id=p.id and j.kind='analyze' and j.status in ('queued','running')))
), failed as (
  select count(*) as total from public.jobs j
  where j.status='error' and j.kind in ('analyze','correct','recompute','remainder')
    and j.finished_at>=now()-interval '1 hour'
    and exists(select from pending p where p.post_id=j.post_id)
)
select json_build_object(
  'pending',count(*),
  'stale',count(*) filter(where estimated_since < now()-interval '${minuteLimit} minutes'),
  'oldestSeconds',floor(extract(epoch from now()-min(estimated_since))),
  'failed', (select total from failed),
  'fdcOutage', (select json_build_object(
    'active',s.outage_active,
    'startedAt',to_char(s.outage_started_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endedAt',to_char(s.outage_ended_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
  ) from public.fdc_outage_state s where s.id),
  'fdcWaiting', (select count(*)::int from public.jobs j join public.posts p on p.id=j.post_id
    where j.status in ('queued','running') and j.error='fdc: unavailable' and p.deleted_at is null)
) from pending;
rollback;
`;

export function assess(counts) {
  const {pending,stale,oldestSeconds,failed}=counts;
  if (![pending,stale,failed].every(value=>Number.isSafeInteger(value)&&value>=0) ||
      stale>pending || (pending===0 ? oldestSeconds!==null : !Number.isSafeInteger(oldestSeconds))) {
    throw new CheckError('Invalid screening aggregate');
  }
  // A negative age fails closed instead of reading as recent, and says where to look.
  if (oldestSeconds!==null&&oldestSeconds<0) throw new CheckError('Negative pending age · check the server clock or a future Storage time');
  const stalled=stale>0||failed>0;
  return {exitCode:stalled?2:0,message:`Photo screening ${stalled?'stalled':'clear'} · pending=${pending} stale>${minuteLimit}m=${stale} oldest_estimated_seconds=${oldestSeconds??'none'} failed_1h=${failed}`};
}

export function readCounts({env=process.env,spawn=spawnSync}={}) {
  let db;
  try { db=new URL(env.SUPABASE_DB_URL); } catch { throw new CheckError('Missing database configuration'); }
  // The configured URL is the transaction pooler (6543). The read connects to the same
  // pooler host on 5432, session mode, because PGOPTIONS and SET LOCAL need a session.
  if (!['postgres:','postgresql:'].includes(db.protocol) || !/\.pooler\.supabase\.com$/.test(db.hostname) || db.port!=='6543') {
    throw new CheckError('Expected configured production pooler');
  }
  const result=spawn(env.MFA_PSQL||'/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1'],{
    env:{PATH:env.PATH,PGHOST:db.hostname,PGPORT:'5432',PGUSER:decodeURIComponent(db.username),
      PGPASSWORD:decodeURIComponent(db.password),PGDATABASE:db.pathname.slice(1),
      PGSSLMODE:'require',PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c default_transaction_read_only=on',
      PGAPPNAME:'mfa-screening-stall'},
    input:query,encoding:'utf8',timeout:10000,killSignal:'SIGKILL',maxBuffer:4096,
  });
  if (result.error?.code==='ENOENT')throw new CheckError('psql not found');
  if (result.status!==0)throw new CheckError(`Screening database read failed (${result.error?.code??'exit '+(result.status??result.signal)})`);
  let parsed;
  try { parsed=JSON.parse(result.stdout); } catch { throw new CheckError('Screening database read was not JSON'); }
  if (!parsed||typeof parsed!=='object'||Array.isArray(parsed)) throw new CheckError('Screening aggregate was not an object');
  return parsed;
}

export function run({read=readCounts,write=console.log}={}) {
  const outcome=assess(read());
  write(outcome.message);
  return outcome.exitCode;
}
