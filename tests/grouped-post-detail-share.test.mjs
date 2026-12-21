// PPLX #1917 bug 1: grouped public detail must keep share_code so PostDetailHeader can mount MealShare.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('getPostDetailCore loads feed share columns for grouped member posts', () => {
  const items = readFileSync(new URL('../src/lib/posts/items.ts', import.meta.url), 'utf8');
  assert.match(items, /grouped \? supabase\.from\("posts"\)\.select\(FEED_POST_COLUMNS\)/);
  assert.match(items, /import \{ FEED_POST_COLUMNS/);
});

test('PostDetail passes the grouped card (with share_code) into PostDetailHeader for MealShare', () => {
  const header = readFileSync(new URL('../src/components/PostDetailHeader.tsx', import.meta.url), 'utf8');
  const detail = readFileSync(new URL('../src/components/PostDetail.tsx', import.meta.url), 'utf8');
  assert.match(header, /post\?\.visibility==='everyone'&&post\.share_code&&<MealShare/);
  assert.match(detail, /post=\{card/);
  assert.match(detail, /group=\{group\}/);
});