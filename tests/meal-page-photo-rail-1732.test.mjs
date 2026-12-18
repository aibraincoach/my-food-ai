import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// #1732 Part 1: the meal page moves between photos with the feed card's own
// swipe rail — one shared piece, no second mechanism and no phone arrows.
const read = name => readFileSync(new URL('../src/components/' + name, import.meta.url), 'utf8');
const carousel = read('Carousel.tsx'), meal = read('OutlineOverlay.tsx'), rail = read('PhotoRail.tsx');

test('one rail implementation: the feed card and the meal page both use PhotoRail, and neither keeps its own rail or arrows', () => {
  assert.match(carousel, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(meal, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(carousel, /<PhotoRail count=\{totalSlides\} index=\{index\} onIndexChange=\{changeIndex\}/);
  assert.match(carousel, /const changeIndex=\(next:number\)=>\{setIndex\(next\);onSlideChange\?\.\(Math\.min\(next,shown\.length-1\)\);\}/, 'the feed card still tells its parent which slide is showing (the dots), clamped to the photo slides');
  assert.match(meal, /<PhotoRail count=\{totalSlides\} index=\{selectedIndex\} onIndexChange=\{setSlide\}/);
  // The scroll-snap row and the desktop Previous/Next buttons live only in PhotoRail.
  assert.match(rail, /snap-x snap-mandatory/);
  assert.ok(!/snap-x/.test(carousel), 'Carousel has no rail of its own');
  assert.ok(!/snap-x/.test(meal), 'meal page has no rail of its own');
  assert.ok(!/previousSlide|nextSlide/.test(carousel), 'no meal-card arrows outside the shared rail');
  assert.ok(!/previousSlide|nextSlide/.test(meal), 'no meal-page arrows outside the shared rail');
  // Phone: the arrows are desktop-only, as on the feed card.
  assert.match(rail, /hidden size-8 .* desktop:flex/);
});

test('the outlined first photo is the first slide; the rail locks while an outline is being drawn', () => {
  assert.match(meal, /locked=\{drawing\}/);
  assert.match(meal, /const activePhoto:DetailPhoto\|null=firstSlide\?\.kind==='photo'/);
  assert.match(meal, /\{activePhoto && \(!drink \|\| drink.source === 'item'\) \? <>/, 'the interactive photo box (outlines, drawing) is the first slide');
  assert.match(meal, /\{visibleSlides\.slice\(1\)\.map\(/, 'the other photos follow in the same rail');
});

test("the owner's Add-a-photo / Leftovers tile is the last slide on both the feed card and the meal page; a visitor gets none", () => {
  assert.match(meal, /const showTile=Boolean\(owner\)&&status==='ready'&&!readOnly/);
  assert.match(meal, /\{showTile&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
  assert.match(meal, /t\('addLeftoversPhoto'\)/);
  assert.match(meal, /const totalSlides=visibleSlides\.length\+\(showTile\?1:0\)/);
  assert.match(carousel, /!readOnly&&canAddNotEaten&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
});
