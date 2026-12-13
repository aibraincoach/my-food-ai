import {readFileSync} from 'node:fs';

const labels = new Map([
  ['passed', 'Passed'], ['failed', 'Failed'], ['skipped', 'Skipped'], ['not-run', 'Not run'],
]);
const visibleText = value => typeof value === 'string' && value.trim().length > 0;
const markdown = value => value.trim().replace(/[\\|]/g, '\\$&').replace(/[\r\n]+/g, ' ');

function render({requiredChecks, checks}) {
  if (!Array.isArray(requiredChecks) || !requiredChecks.every(visibleText)) {
    throw new Error('requiredChecks must list the check names from the plan.');
  }
  if (!checks || typeof checks !== 'object' || Array.isArray(checks)) {
    throw new Error('checks must be an object keyed by check name.');
  }
  const recorded = new Map(Object.entries(checks));
  const names = new Set([...requiredChecks, ...recorded.keys()]);
  const rows = ['## Verification', '', '| Check | Result | Evidence or reason |', '| --- | --- | --- |'];
  for (const name of names) {
    if (!visibleText(name)) throw new Error('A check name is empty.');
    if (!recorded.has(name)) {
      rows.push(`| ${markdown(name)} | Unverified | The run record has no result for this check. |`);
      continue;
    }
    const check = recorded.get(name);
    if (!labels.has(check?.status)) throw new Error(`Invalid status for ${name}.`);
    const field = ['passed', 'failed'].includes(check.status) ? 'evidence' : 'reason';
    if (!visibleText(check[field])) throw new Error(`${name} is missing ${field}.`);
    rows.push(`| ${markdown(name)} | ${labels.get(check.status)} | ${markdown(check[field])} |`);
  }
  return rows.join('\n');
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/format-verification.mjs <run-record.json>');
  console.log(render(JSON.parse(readFileSync(process.argv[2], 'utf8'))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
