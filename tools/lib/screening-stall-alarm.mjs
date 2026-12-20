import { spawnSync } from 'node:child_process';
import { CheckError, assess, readCounts, safeMessage } from './screening-stall.mjs';

const targets = ['cursor-builder@myfoodai', 'intake-lead@myfoodai'];
const outageTargets = ['plan-planner@myfoodai', 'intake-lead@myfoodai'];
const fixture = { pending: 1, stale: 1, oldestSeconds: 601, failed: 0,
  fdcOutage: { active: false, startedAt: '2026-12-20T15:43:00Z', endedAt: '2026-12-20T16:10:00Z' }, fdcWaiting: 9 };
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

/** Reads the outage state from the same aggregate; a missing field means no outage to announce. */
function parseOutage(counts) {
  const state = counts.fdcOutage;
  if (state == null) return { active: false, startedAt: null, endedAt: null, waiting: 0 };
  if (typeof state !== 'object' || Array.isArray(state)) throw new CheckError('Invalid outage state');
  if (typeof state.active !== 'boolean') throw new CheckError('Invalid outage state');
  const stamp = value => {
    if (value == null) return null;
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new CheckError('Invalid outage state');
    return value;
  };
  const waiting = counts.fdcWaiting;
  if (!Number.isSafeInteger(waiting) || waiting < 0) throw new CheckError('Invalid outage state');
  return { active: state.active, startedAt: stamp(state.startedAt), endedAt: stamp(state.endedAt), waiting };
}

function outageMessages(outage) {
  const rows = [];
  if (outage.startedAt) {
    rows.push({
      kind: 'start', epoch: Math.floor(Date.parse(outage.startedAt) / 1000),
      summary: 'USDA FoodData Central outage: meals are waiting',
      body: `USDA FoodData Central outage started at ${outage.startedAt} · ${outage.waiting} meals waiting. Meals wait up to 7 days; the cron probes USDA every 5 minutes and releases them when it answers.`,
    });
  }
  // A new outage keeps the previous outage's ended_at, so an end is announced
  // only once the outage is no longer active.
  if (outage.endedAt && !outage.active) {
    rows.push({
      kind: 'end', epoch: Math.floor(Date.parse(outage.endedAt) / 1000),
      summary: 'USDA FoodData Central outage ended',
      body: `USDA FoodData Central outage ended at ${outage.endedAt}. Waiting meals are being released a few at a time.`,
    });
  }
  return rows;
}

// One row per seat per outage transition: the row id carries the transition
// timestamp, so a later run sees the existing row and a new outage gets new ones.
/** Queues the outage start/end rows. Returns the seat:kind pairs it failed to reach. */
export function notifyOutage(outage, { dryRun = false, spawn = spawnSync, out = console.log } = {}) {
  const options = { encoding: 'utf8', timeout: 10_000, maxBuffer: 16_384 };
  const failed = [];
  for (const row of outageMessages(outage)) {
    for (const target of outageTargets) {
      const seat = target.split('@')[0];
      const id = `qitem-fdc-outage-${row.kind}-${row.epoch}-${seat}`;
      const priority = 'routine';
      if (dryRun) { out(JSON.stringify({ id, target, priority, summary: row.summary, body: row.body })); continue; }
      try {
        // Any non-zero show (including rig being down) counts as "not queued yet":
        // a duplicate message is safer than a missed one, and the fixed id still dedups.
        if (spawn('rig', ['queue', 'show', id, '--json'], options).status === 0) continue;
        const sent = spawn('rig', ['queue', 'create', '--id', id, '--destination', target, '--priority', priority,
          '--summary', row.summary, '--body', '-', '--json'], { ...options, input: row.body });
        if (sent.status !== 0) failed.push(`${row.kind}:${seat}`);
      } catch {
        failed.push(`${row.kind}:${seat}`);
      }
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
  let line, code, counts;
  try {
    counts = dryRun ? fixture : read ? read() : readCounts();
    const outcome = assess(counts);
    line = outcome.message;
    code = outcome.exitCode;
  } catch (error) {
    line = `Photo screening check failed · ${safeMessage(error)}`;
    try { err(line); } catch {}
    deliver('broken', line);
    return 1;
  }
  try { out(line); } catch {}
  if (code === 2) deliver('stall', line);
  // The outage read shares the one query; a bad outage part is logged and
  // never suppresses the screening result or changes its exit code.
  try {
    const outage = parseOutage(counts);
    for (const seat of notifyOutage(outage, { dryRun, spawn, out: dryRun ? err : out })) {
      err(`USDA outage message delivery failed for ${seat}`);
    }
  } catch {
    try { err('USDA outage status unavailable'); } catch {}
  }
  return code;
}
