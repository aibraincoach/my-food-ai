import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const PATHS = [
  'src/components/places/ChoosePlaceSheet.tsx',
  'src/components/places/NamePlaceSheet.tsx',
  'src/components/places/RemovePlaceSheet.tsx',
  'src/components/places/MealPlaceSection.tsx',
  'src/components/map/OwnMealMap.tsx',
  'src/lib/location/capture.ts',
  'src/app/api/posts/[id]/place/route.ts',
  'src/app/api/places/route.ts',
  'src/app/api/places/[id]/route.ts',
];

const read = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

function absoluteFetchUrls(source) {
  const urls = [];
  for (const m of source.matchAll(/fetch\s*\(\s*[`'"](https?:\/\/[^`'"]+)[`'"]/g)) urls.push(m[1]);
  for (const m of source.matchAll(/fetch\s*\(\s*(https?:\/\/[^,\s)]+)/g)) urls.push(m[1]);
  return urls;
}

test('meal place capture and naming UI only calls same-origin APIs', () => {
  for (const path of PATHS) {
    const source = read(path);
    assert.doesNotMatch(source, /nominatim|geocode|maps\.google|mapbox\.com/i, path);
    const bad = absoluteFetchUrls(source).filter(url => !/^\//.test(url));
    assert.deepEqual(bad, [], path + ' must not fetch external hosts: ' + bad.join(', '));
    for (const m of source.matchAll(/fetch\s*\(\s*`([^`]+)`/g)) {
      const url = m[1];
      if (url.includes('${')) {
        assert.match(url, /^\/api\//, `${path}: template fetch must stay on /api/* (${url})`);
      }
    }
  }
});

test('place API routes talk to Supabase only (no outbound geocode)', () => {
  for (const path of ['src/app/api/posts/[id]/place/route.ts', 'src/app/api/places/route.ts', 'src/app/api/places/[id]/route.ts']) {
    const source = read(path);
    assert.doesNotMatch(source, /\bfetch\s*\(/);
    assert.match(source, /createClient|@\/lib\/supabase/);
  }
});