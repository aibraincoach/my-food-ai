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
  'a0000001', 'a0000002', 'a0000003', 'a0000004', 'a0000099', 'a00000f', 'a00000ab',
]);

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

function allowedEight(hex) {
  const lower = hex.toLowerCase();
  if (lower === '00000000' || isRepeatedEight(lower)) return true;
  if (ALLOWED_EIGHT.has(lower)) return true;
  if (/^0{7}[0-9a-f]$/.test(lower)) return true;
  return false;
}

/** Invented fixture ids only; never treat arbitrary tests/ or scripts/ uuids as allowed. */
function allowedUuid(uuid) {
  const lower = uuid.toLowerCase();
  if (/^00000000-0000-0000-0000-[0-9a-f]{12}$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-0000-0000-0000-[0-9a-f]{12}$/.test(lower)) return true;
  if (lower.startsWith('70000000-0000-0000-0000-')) return true;
  if (lower.startsWith('11111111-1111-4111-8111-')) return true;
  if (lower === '00000001-1111-4111-8111-111111111111') return true;
  if (lower === '00000002-1111-4111-8111-111111111111') return true;
  if (/^[0-9a-f]{8}-2222-4222-8222-222222222222$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-3333-4333-8333-333333333333$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-4444-4444-8444-444444444444$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-5555-4555-8555-555555555555$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-6666-4666-8666-666666666666$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-bbbb-4bbb-8bbb-bbbbbbbbbbbb$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-cccc-4ccc-8ccc-cccccccccccc$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-dddd-4ddd-8ddd-dddddddddddd$/.test(lower)) return true;
  if (lower.startsWith('99999999-9999-4999-8999-')) return true;
  if (/^11111111-1111-1111-1111-111111111111$/.test(lower)) return true;
  if (/^22222222-2222-2222-2222-222222222222$/.test(lower)) return true;
  if (/^33333333-3333-3333-3333-333333333333$/.test(lower)) return true;
  if (lower === '00000000-1111-2222-3333-444444444444') return true;
  if (/^12345678-1234-1234-1234-123456789abc$/.test(lower)) return true;
  if (/^12345678-1234-4321-8123-1234567890[0-9a-f]{2}$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-0000-4000-8000-0000000000[0-9a-f]{2}$/.test(lower)) return true;
  if (/^deadbeef-0000-4000-8000-00000000000[0-9a-f]$/.test(lower)) return true;
  if (/^11870000-0000-4000-8000-00000000000[0-9a-f]$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-0000-4000-8000-aaaaaaaaaa[0-9a-f]{2}$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-d3b4-4bc0-8c4d-8c4d8c4d8c4d$/.test(lower)) return true;
  if (/^0b6a3c2e-1d4f-4a5b-9c8d-7e6f5a4b3c2d$/.test(lower)) return true;
  if (/^44000000-0000-4000-8000-[0-9a-f]{12}$/.test(lower)) return true;
  if (/^14680000-0000-4000-8000-[0-9a-f]{12}$/.test(lower)) return true;
  if (/^[0-9a-f]{8}-1111-4111-8111-111111111111$/.test(lower)) return true;
  if (/^aaaaaaaa-aaaa-4aaa-8aaa-111111111111$/.test(lower)) return true;
  return false;
}

function scanContents(file, text) {
  const hits = [];
  if (file === 'BACKLOG.md' || file.startsWith('docs/backlog-snapshots/')) {
    hits.push('forbidden path');
    return hits;
  }

  if (file.endsWith('.md')) {
    const nutritionFigure = /\d+\s*(?:kcal|g)\b|(?:\d+\.\d+\s*(?:kcal|g)\b)/i;
    for (const line of text.split('\n')) {
      if (!file.startsWith('docs/reviews/') && nutritionFigure.test(line)) {
        if (/ars\.usda\.gov|ARSUserFiles/i.test(line)) continue;
        for (const m of line.matchAll(EIGHT)) {
          if (!allowedEight(m[0])) hits.push('markdown nutrition line');
        }
      }
      for (const m of line.matchAll(GLUED_MEAL_ID)) {
        if (!allowedEight(m[1])) hits.push('glued meal id');
      }
    }
  }

  const scanUuid =
    file.startsWith('docs/') ||
    file.startsWith('tests/') ||
    file.startsWith('scripts/') ||
    /^[A-Za-z0-9._-]+\.md$/.test(file);

  const uuidScanFile =
    scanUuid && !(file.startsWith('docs/reviews/') && !file.endsWith('.md'));
  if (uuidScanFile) {
    for (const m of text.matchAll(POST_PATH)) {
      if (!allowedUuid(m[1])) hits.push('post path');
    }
    for (const m of text.matchAll(UUID)) {
      if (file.startsWith('docs/reviews/') && lineHasBenignUuid(text, m[0])) continue;
      if (!allowedUuid(m[0])) hits.push('uuid');
    }
  }

  if (
    (/^scripts\/numbers\//.test(file) ||
      /^scripts\/fdc\//.test(file) ||
      /^tests\/numbers-/.test(file)) &&
    /\.(mjs|mts|ts|sql)$/i.test(file)
  ) {
    for (const m of text.matchAll(EIGHT)) {
      if (!allowedEight(m[0])) hits.push('numbers eight');
    }
  }

  return [...new Set(hits)];
}

function scanFile(file) {
  let text;
  try {
    text = readFileSync(path.join(ROOT, file), 'utf8');
  } catch {
    return [];
  }
  return scanContents(file, text);
}

function lineHasBenignUuid(text, uuid) {
  const lines = text.split('\n').filter((line) => line.includes(uuid));
  return (
    lines.length > 0
    && lines.every((line) => /perplexity\.ai\/(?:search|session)\//i.test(line) || /github\.com/i.test(line))
  );
}

function keptDocMarkdownFiles() {
  return trackedFiles().filter((file) => file.startsWith('docs/') && file.endsWith('.md'));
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
  assert.deepEqual(scanContents('BACKLOG.md', ''), ['forbidden path']);
  assert.deepEqual(scanContents('docs/backlog-snapshots/example.md', ''), ['forbidden path']);
  const sampleLine = 'prefix abcd1234 on the same line as 420 kcal and 12 g protein';
  const bad = sampleLine.match(EIGHT).filter((h) => !allowedEight(h));
  assert.deepEqual(bad, ['abcd1234']);
});

test('guard fails on a novel invented uuid in tests and in docs', () => {
  const novel = 'abcd1234-1234-4234-8234-123456789abc';
  assert.ok(scanContents('tests/_guard_probe_.mjs', `export const id = '${novel}';`).includes('uuid'));
  assert.ok(scanContents('docs/_guard_probe_.md', `See meal ${novel} in prose.`).includes('uuid'));
});

test('no dead relative links in kept docs', () => {
  const offenders = [];
  for (const file of keptDocMarkdownFiles()) {
    const dead = deadRelativeLinks(file);
    if (dead.length) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `dead doc link: ${offenders.join(', ')}`);
});