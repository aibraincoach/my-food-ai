// #1981: tracked public docs/scripts/tests must not contain real meal identifiers or repository backlog copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';

const SELF = 'tests/docs-no-real-meals.test.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');

const ALLOWED_EIGHT = new Set([
  '00000000', '00000001', '00000002', '00000003', '11111111', '22222222', '33333333',
  'aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd', 'deadbeef',
  'a0000001', 'a0000002', 'a0000003', 'a0000004', 'a0000099', 'a00000f',
]);

/** Known fragments from redacted production meals; never ship these literals again. */
const FORBIDDEN_LITERALS = [
  '1e5f881',
  'a836-4c46-a933',
  'd903fe443122',
  '376e1cae',
  '7184bd65',
  '38de279e',
];

const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EIGHT = /\b[0-9a-f]{8}\b/gi;
const POST_PATH = /\/posts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
const GLUED_MEAL_ID = /(?<=(?:posts?|meals?))([0-9a-f]{8})(?![0-9a-f])/gi;

function trackedFiles() {
  return execFileSync('git', ['ls-files'], {cwd: ROOT, encoding: 'utf8'})
    .split('\n')
    .filter(Boolean)
    .filter((file) => file !== SELF);
}

function isRepeatedEight(hex) {
  return /^(.)\1{7}$/.test(hex);
}

function allowedEight(hex, file) {
  const lower = hex.toLowerCase();
  if (lower === '00000000' || isRepeatedEight(lower)) return true;
  if (ALLOWED_EIGHT.has(lower)) return true;
  if (/^0{7}[0-9a-f]$/.test(lower)) return true;
  return false;
}

function allowedUuid(uuid, file) {
  const lower = uuid.toLowerCase();
  if (lower.startsWith('00000000-0000-0000-0000-')) return true;
  if (lower.startsWith('00000000-0000-4000-8000-')) return true;
  if (lower.startsWith('11111111-1111-4111-8111-')) return true;
  if (/^0000000[12]-1111-4111-8111-111111111111$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-2222-4222-8222-222222222222$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-3333-4333-8333-333333333333$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-bbbb-4bbb-8bbb-bbbbbbbbbbbb$/.test(lower)) return true;
  if (lower.startsWith('99999999-9999-4999-8999-')) return true;
  if (file.startsWith('tests/') || file.startsWith('scripts/')) return true;
  return false;
}

function scanFile(file) {
  const hits = [];
  if (file === 'BACKLOG.md' || file.startsWith('docs/backlog-snapshots/')) {
    hits.push('forbidden path');
    return hits;
  }
  let text;
  try {
    text = readFileSync(path.join(ROOT, file), 'utf8');
  } catch {
    return hits;
  }

  const lower = text.toLowerCase();
  for (const frag of FORBIDDEN_LITERALS) {
    if (lower.includes(frag)) hits.push('forbidden literal');
  }

  if (file.endsWith('.md') && !file.startsWith('docs/reviews/')) {
    const nutritionFigure = /\d+\s*(?:kcal|g)\b|(?:\d+\.\d+\s*(?:kcal|g)\b)/i;
    for (const line of text.split('\n')) {
      if (nutritionFigure.test(line)) {
        if (/ars\.usda\.gov|ARSUserFiles/i.test(line)) continue;
        for (const m of line.matchAll(EIGHT)) {
          if (!allowedEight(m[0], file)) hits.push('markdown nutrition line');
        }
      }
      for (const m of line.matchAll(GLUED_MEAL_ID)) {
        if (!allowedEight(m[1], file)) hits.push('glued meal id');
      }
    }
  }

  if (file.startsWith('docs/reviews/') && file.endsWith('.md')) {
    for (const m of text.matchAll(POST_PATH)) {
      if (!allowedUuid(m[1], file)) hits.push('post path');
    }
    for (const m of text.matchAll(UUID)) {
      if (lineHasBenignUuid(text, m[0])) continue;
      if (!allowedUuid(m[0], file)) hits.push('uuid in review');
    }
  }

  if (file.startsWith('docs/') && !file.startsWith('docs/reviews/')) {
    for (const m of text.matchAll(POST_PATH)) {
      if (!allowedUuid(m[1], file)) hits.push('post path');
    }
    for (const m of text.matchAll(UUID)) {
      if (lineHasBenignUuid(text, m[0])) continue;
      if (!allowedUuid(m[0], file)) hits.push('uuid in doc');
    }
  }

  return [...new Set(hits)];
}

function lineHasBenignUuid(text, uuid) {
  const lines = text.split('\n').filter((line) => line.includes(uuid));
  return (
    lines.length > 0
    && lines.every((line) => /perplexity\.ai\/(?:search|session)\//i.test(line) || /github\.com/i.test(line))
  );
}

function keptDocMarkdownFiles() {
  return trackedFiles().filter(
    (file) => file.startsWith('docs/') && file.endsWith('.md') && !file.startsWith('docs/reviews/'),
  );
}

function deadRelativeLinks(file) {
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  const dead = [];
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    let target = m[1].split('#')[0].trim();
    if (!target || /^https?:/i.test(target) || target.startsWith('mailto:')) continue;
    const resolved = path.normalize(path.join(ROOT, path.dirname(file), target));
    if (!existsSync(resolved)) dead.push(target);
  }
  return dead;
}

test('no repository backlog copies or real meal identifiers in public tracked files', () => {
  assert.equal(existsSync(path.join(ROOT, 'BACKLOG.md')), false);
  assert.equal(existsSync(path.join(ROOT, 'docs/backlog-snapshots')), false);

  const offenders = [];
  for (const file of trackedFiles()) {
    if (!/^(docs\/|scripts\/|tests\/|[A-Za-z0-9._-]+\.md$)/.test(file)) continue;
    const hits = scanFile(file);
    if (hits.length) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `meal or backlog guard hit: ${offenders.join(', ')}`);
});

test('guard fails on a synthetic backlog path and nutrition-line meal prefix', () => {
  assert.deepEqual(scanFile('BACKLOG.md'), ['forbidden path']);
  assert.deepEqual(scanFile('docs/backlog-snapshots/example.md'), ['forbidden path']);
  const sampleLine = 'prefix abcd1234 on the same line as 420 kcal and 12 g protein';
  const bad = sampleLine.match(EIGHT).filter((h) => !allowedEight(h, 'docs/example.md'));
  assert.deepEqual(bad, ['abcd1234']);
});

test('no dead relative links in kept docs', () => {
  const offenders = [];
  for (const file of keptDocMarkdownFiles()) {
    const dead = deadRelativeLinks(file);
    if (dead.length) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `dead doc link: ${offenders.join(', ')}`);
});