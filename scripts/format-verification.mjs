import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const labels = new Map([
  ['passed', 'Passed'], ['failed', 'Failed'], ['skipped', 'Skipped'], ['not-run', 'Not run'],
]);
const visibleText = value => typeof value === 'string' && value.trim().length > 0;
const markdown = value => value.trim().replace(/[\\|]/g, '\\$&').replace(/[\r\n]+/g, ' ');

export function renderVerification({requiredChecks, checks}) {
  if (!Array.isArray(requiredChecks) || !requiredChecks.every(visibleText)) {
    throw new Error('requiredChecks must list the check names from the plan.');
  }
  if (!checks || typeof checks !== 'object' || Array.isArray(checks)) {
    throw new Error('checks must be an object keyed by check name.');
  }
  const required = new Set(requiredChecks.map(name => name.trim()));
  if (required.size !== requiredChecks.length) throw new Error('The plan repeats a required check name.');

  const recorded = new Map();
  for (const [key, check] of Object.entries(checks)) {
    const name = key.trim();
    if (!name) throw new Error('A check name is empty.');
    if (recorded.has(name)) throw new Error(`The run record repeats ${name}.`);
    recorded.set(name, check);
  }

  const names = new Set([...required, ...recorded.keys()]);
  const rows = ['## Verification', ''];
  if (!required.size) rows.push('The run record lists no required checks.', '');
  if (!names.size) return rows.join('\n').trimEnd();
  rows.push('| Check | Result | Evidence or reason |', '| --- | --- | --- |');
  for (const name of names) {
    if (!recorded.has(name)) {
      rows.push(`| ${markdown(name)} | Unverified | The run record has no result for this check. |`);
      continue;
    }
    const check = recorded.get(name);
    if (!labels.has(check?.status)) throw new Error(`Invalid status for ${name}.`);
    const field = ['passed', 'failed'].includes(check.status) ? 'evidence' : 'reason';
    if (!visibleText(check[field])) throw new Error(`${name} is missing ${field}.`);
    const label = required.has(name) ? name : `${name} (additional)`;
    rows.push(`| ${markdown(label)} | ${labels.get(check.status)} | ${markdown(check[field])} |`);
  }
  return rows.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/format-verification.mjs <run-record.json>');
    console.log(renderVerification(JSON.parse(readFileSync(process.argv[2], 'utf8'))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
