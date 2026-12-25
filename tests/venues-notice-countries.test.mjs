// #1592 rework: venue notices name only loaded countries (venue-data-countries.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
  formatOvertureBodyEn,
  formatOvertureBodyJa,
  formatOvertureFilteredNoticeEn,
  loadedVenueCountryCodes,
} from '../src/lib/venues/filtered-notice.ts';
import {OVERTURE_FILTERED_NOTICE} from '../src/lib/venues/licence-texts.ts';

const ALL_NAMES_EN = {
  CA: 'Canada',
  US: 'United States',
  JP: 'Japan',
  ID: 'Indonesia',
  VN: 'Vietnam',
  TH: 'Thailand',
  MY: 'Malaysia',
  SG: 'Singapore',
};

const loaded = new Set(loadedVenueCountryCodes());

test('venue notices match venue-data-countries.json and name no extra country', () => {
  const enMessage = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).notices.overtureBody;
  const jaMessage = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8')).notices.overtureBody;
  assert.equal(enMessage, formatOvertureBodyEn());
  assert.equal(jaMessage, formatOvertureBodyJa());
  assert.equal(OVERTURE_FILTERED_NOTICE, formatOvertureFilteredNoticeEn());
  const blob = [enMessage, jaMessage, OVERTURE_FILTERED_NOTICE].join('\n');
  for (const [code, name] of Object.entries(ALL_NAMES_EN)) {
    const mentioned = blob.includes(name);
    if (loaded.has(code)) assert.ok(mentioned, `expected loaded country ${code} (${name}) in notices`);
    else assert.ok(!mentioned, `notice must not name unloaded country ${code} (${name})`);
  }
});

test('import_overture builds filtered_notice from the same country list file', () => {
  const script = readFileSync(new URL('../scripts/venues/import_overture.py', import.meta.url), 'utf8');
  assert.match(script, /venue-data-countries\.json/);
  assert.match(script, /format_filtered_notice/);
  assert.doesNotMatch(script, /eight countries/);
});

test('import_overture format_filtered_notice accepts an empty country list', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const snippet = [
    'import importlib.util, pathlib, sys',
    "path = pathlib.Path('scripts/venues/import_overture.py')",
    'spec = importlib.util.spec_from_file_location("import_overture", path)',
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    'notice = mod.format_filtered_notice([])',
    "assert 'the selected region' in notice, notice",
  ].join('\n');
  const result = spawnSync('python3', ['-c', snippet], {cwd: repoRoot, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.stdout);
});