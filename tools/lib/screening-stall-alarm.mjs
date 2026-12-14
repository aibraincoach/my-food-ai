import { spawnSync } from 'node:child_process';
import { run, safeMessage } from './screening-stall.mjs';

const targets = ['build-builder@myfoodai', 'intake-lead@myfoodai'];
const fixture = { pending: 1, stale: 1, oldestSeconds: 601, failed: 0 };
const alerts = {
  stall: { summary: 'Photo screening stall requires investigation',
    next: 'Check worker claims, diagnose affected jobs and requeue only the verified stuck screening work. Never bulk-release held photos.' },
  broken: { summary: 'Photo screening check is broken',
    next: 'The stall check could not run, so a stall would go unseen. Fix its configuration, psql or database access, then run it once by hand.' },
};

// While a stall or a broken check persists, each run pages again in the next
// half hour (the row id carries the half hour), once per seat: deliberate.
// --dry-run always uses the stalled fixture; the broken path has no dry run and
// is covered by the injected-read tests instead.
/** Queues one urgent row per seat, at most once per half hour per kind. Returns the seats it failed to reach. */
export function notify(kind, line, { dryRun = false, spawn = spawnSync, now = Date.now, out = console.log } = {}) {
  const { summary, next } = alerts[kind];
  const halfHour = Math.floor(now() / 1_800_000);
  const body = `${line}\n${next}`;
  const options = { encoding: 'utf8', timeout: 10_000, maxBuffer: 16_384 };
  const failed = [];
  for (const target of targets) {
    const seat = target.split('@')[0];
    const id = `qitem-screening-${kind}-${halfHour}-${seat}`;
    if (dryRun) { out(JSON.stringify({ id, target, priority: 'urgent', summary, body })); continue; }
    // Each seat on its own: one seat's failure never stops the other's page.
    try {
      // Any non-zero show (including rig being down) counts as "not queued yet":
      // a duplicate page is safer than a missed one, and the fixed id still dedups.
      if (spawn('rig', ['queue', 'show', id, '--json'], options).status === 0) continue;
      const sent = spawn('rig', ['queue', 'create', '--id', id, '--destination', target, '--priority', 'urgent',
        '--summary', summary, '--body', '-', '--json'], { ...options, input: body });
      if (sent.status !== 0) failed.push(seat);
    } catch {
      failed.push(seat);
    }
  }
  return failed;
}

/** 0 clear, 2 stalled, 1 the check is broken or the argument is wrong (only a broken check pages). Delivery never changes the code. */
export function main(argv, { read, spawn, now, out = console.log, err = console.error } = {}) {
  const dryRun = argv.length === 1 && argv[0] === '--dry-run';
  if (argv.length && !dryRun) { err('Expected no argument or --dry-run'); return 1; }
  const deliver = (kind, line) => {
    try {
      for (const seat of notify(kind, line, { dryRun, spawn, now, out })) err(`Photo screening ${kind} alarm delivery failed for ${seat}`);
    } catch {
      err(`Photo screening ${kind} alarm delivery failed`);
    }
  };
  let line, code;
  try {
    code = run({ ...(dryRun ? { read: () => fixture } : read ? { read } : {}), write: result => { line = result; } });
  } catch (error) {
    line = `Photo screening check failed · ${safeMessage(error)}`;
    try { err(line); } catch {}
    deliver('broken', line);
    return 1;
  }
  try { out(line); } catch {}
  if (code === 2) deliver('stall', line);
  return code;
}
