import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('public area map never calls owner-only place RPCs', () => {
  const areas = read('src/app/api/map/areas/route.ts');
  assert.doesNotMatch(areas, /map_my_places|my_places|meal_place|owner_places/);
  assert.match(areas, /map_public_areas/);
  assert.match(areas, /readPublicMeals/);
});

test('0196 map_public_areas excludes public meals near the poster saved places', () => {
  const m0196 = read('supabase/migrations/0196_meal_places.sql');
  assert.match(m0196, /create or replace function public\.map_public_areas/);
  assert.match(m0196, /owner_places op[\s\S]*same_place\(op\.lat, op\.lng, l\.lat, l\.lng\)/);
});

test('meal report snapshots whitelist items only (no place fields)', () => {
  const sql = read('supabase/migrations/0116_meal_reports.sql');
  const block = sql.slice(sql.indexOf('jsonb_build_object(\'items\''), sql.indexOf('into shown'));
  assert.doesNotMatch(block, /place|owner_places|post_locations/);
});

test('GET /api/map/mine returns 401 for signed-out visitors', async () => {
  const source = ts.transpileModule(read('src/app/api/map/mine/route.ts'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    Response,
    require(name) {
      if (name === '@/lib/supabase/server') {
        return {createClient: async () => ({auth: {getUser: async () => ({data: {user: null}}), rpc: async () => { throw Error('should not rpc'); }}})};
      }
      if (name === '@/lib/cancellation') return {abortSignals: {any: signals => signals[0], timeout: () => new AbortController().signal}};
      if (name === '@/lib/map/map') return {parseOwnMapResponse: () => null};
      throw Error('missing ' + name);
    },
  });
  const response = await exports.GET(new Request('http://app.invalid/api/map/mine'));
  assert.equal(response.status, 401);
});