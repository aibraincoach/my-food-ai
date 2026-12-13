import { spawnSync } from 'node:child_process';
import { run } from './screening-stall.mjs';

const targets = ['build-builder@myfoodai', 'intake-lead@myfoodai'];
const fixture = { pending: 1, stale: 1, oldestSeconds: 601, failed: 0 };

function notify(line, dryRun) {
  const halfHour = Math.floor(Date.now() / 1_800_000);
  const body = line + '\nCheck worker claims, diagnose affected jobs and requeue only the verified stuck screening work. Never bulk-release held photos.';
  const options = { encoding: 'utf8', timeout: 10_000, maxBuffer: 16_384 };

  for (const target of targets) {
    const seat = target.split('@')[0];
    const id = `qitem-screening-stall-${halfHour}-${seat}`;
    if (dryRun) {
      console.log(JSON.stringify({ id, target, priority: 'urgent', body }));
      continue;
    }

    const prior = spawnSync('rig', ['queue', 'show', id, '--json'], options);
    if (prior.status === 0) continue;

    const sent = spawnSync('rig', ['queue', 'create', '--id', id, '--destination', target, '--priority', 'urgent',
      '--summary', 'Photo screening stall requires investigation', '--body', '-', '--json'], { ...options, input: body });
    if (sent.status !== 0) {
      console.error(`Photo screening alarm delivery failed for ${seat}`);
      process.exitCode = 1;
    }
  }
}

try {
  const args = process.argv.slice(2);
  const dryRun = args.length === 1 && args[0] === '--dry-run';
  if (args.length && !dryRun) throw Error('Expected no argument or --dry-run');

  let line;
  const code = run({ ...(dryRun ? { read: () => fixture } : {}), write: result => { line = result; } });
  console.log(line);
  process.exitCode = code;
  if (code === 2) notify(line, dryRun);
} catch {
  console.error('Photo screening alarm failed · review runtime or delivery');
  process.exitCode = 1;
}
