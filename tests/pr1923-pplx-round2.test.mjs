import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = rel => readFileSync(new URL(`../src/components/${rel}`, import.meta.url), 'utf8');

test('SocialSettings reads notification permission after mount (no denied SSR/client mismatch)', () => {
  const source = read('social/SocialSettings.tsx');
  assert.match(source, /useState<NotificationPermission\|undefined>\(undefined\)/);
  assert.match(source, /useEffect\(\(\)=>\{setPushPerm\(pushPermission\(\)\);\},\[\]\)/);
  assert.doesNotMatch(source, /typeof window==='undefined'\?undefined:pushPermission\(\)/);
});

test('OutlineOverlay photo strip buttons expose accessible names and current photo', () => {
  const source = read('OutlineOverlay.tsx');
  assert.match(source, /aria-label=\{t\('mealPhotoNumber'/);
  assert.match(source, /aria-current=\{index===activePhotoOnlyIndex\?'true':undefined\}/);
});

test('meal owners on multi-photo meals can clear the photo tag for meal-wide comments', () => {
  const source = read('Thread.tsx');
  assert.match(source, /onClearMedia=\{photoOrder\.length>1\?\(\)=>setComposerMediaId\(null\):undefined\}/);
  assert.doesNotMatch(source, /onClearMedia=\{mealOwner\?undefined/);
});

test('AppPresenceBeacon skips presence pings for guests and stops on 401', () => {
  const source = read('AppPresenceBeacon.tsx');
  assert.match(source, /getSession\(\)/);
  assert.match(source, /response\.status === 401/);
  assert.match(source, /signedIn/);
});

test('MealGroupSuggest guards empty join postIds and avoids fabricated eaten_at times', () => {
  const source = read('MealGroupSuggest.tsx');
  assert.match(source, /data\.postIds\.length > 0/);
  assert.doesNotMatch(source, /return new Date\(\)\.toISOString\(\)/);
});

test('meal-photo-go listener is isolated and dead photoIndex state is removed', () => {
  const overlay = read('OutlineOverlay.tsx');
  assert.match(overlay, /meal-photo-active[\s\S]*\}, \[postId, railIndex/);
  assert.match(overlay, /meal-photo-go[\s\S]*\}, \[postId, visibleSlides\]/);
  assert.doesNotMatch(read('Thread.tsx'), /photoIndex/);
  assert.doesNotMatch(read('social/MealReplies.tsx'), /photoIndex/);
});