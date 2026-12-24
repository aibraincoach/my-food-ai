// #1592 privacy: venue names and place_id stay owner-only; public map and other readers never select them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}
const root = new URL('..', import.meta.url).pathname;

test('only the owner venue route and venue services reference the venues table or post_locations.place_id', () => {
  const allowed = new Set([
    'src/app/api/posts/[id]/venue/route.ts',
    'src/lib/venues/service.ts',
    'src/lib/venues/attach.ts',
    'src/lib/venues/refresh.ts',
    'src/lib/venues/types.ts',
    'src/lib/venues/validation.ts',
    'src/lib/venues/lookup.ts',
    'src/lib/venues/r2-store.ts',
    'src/lib/venues/local-store.ts',
    'src/lib/agents/owner-tables.ts',
    'src/lib/venues/licence-texts.ts',
    'src/lib/venues/geohash.ts',
    'src/lib/venues/category.ts',
    'src/components/places/MealVenueSection.tsx',
    'src/components/places/ChooseVenueSheet.tsx',
    'src/components/PostDetail.tsx',
  ]);
  const offenders = [];
  for (const file of walk(join(root, 'src'))) {
    const rel = file.slice(root.length);
    const source = readFileSync(file, 'utf8');
    if (rel === 'src/lib/agents/owner-tables.ts') {
      assert.match(source, /'venues'/);
      assert.match(source, /'post_locations\.place_id'/);
      continue;
    }
    if (allowed.has(rel)) continue;
    if (/from\(['"]venues['"]\)|\.from\(['"]post_locations['"]\)\.select\([^)]*place_id/.test(source)) offenders.push(rel);
    if (/place_id/.test(source) && /post_locations/.test(source)) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], 'unexpected readers of venue/place_id: ' + offenders.join(', '));
});

test('the public area map stays unchanged: no venue names or place_id', () => {
  const migration = readFileSync(join(root, 'supabase/migrations/0173_meals_map.sql'), 'utf8');
  const start = migration.indexOf('create function public.map_public_areas');
  const body = migration.slice(start);
  assert.doesNotMatch(body, /venues|place_id/);
  const newMigration = readFileSync(join(root, 'supabase/migrations/0197_venues.sql'), 'utf8');
  assert.doesNotMatch(newMigration, /map_public_areas/, '0197 does not touch the public area map');
});

test('the notices page carries the Overture licence texts and the filtered-data notice', () => {
  const page = readFileSync(join(root, 'src/app/notices/page.tsx'), 'utf8');
  for (const token of ['CDLA', 'APACHE', 'FOURSQUARE', 'OVERTURE_FILTERED_NOTICE', 'overtureBody']) assert.ok(page.includes(token), token);
  const middleware = readFileSync(join(root, 'src/middleware.ts'), 'utf8');
  assert.ok(middleware.includes("'/notices'") && middleware.includes('"/notices"'));
});
