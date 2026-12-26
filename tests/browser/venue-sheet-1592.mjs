// #1592: venue choose sheet layout — measured in a real browser (class names alone are not enough).
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/venue-sheet-1592.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {build} from 'esbuild';
import {compile} from '@tailwindcss/node';
import {Scanner} from '@tailwindcss/oxide';
import {splitPhrases} from './japanese-lines.mjs';

const root = new URL('../..', import.meta.url).pathname;
const engine = process.env.ONLY_ENGINE ?? 'chromium';
const shots = process.env.SHOTS;
const memFreeKb = Number(fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemFree:\s+(\d+)/m)?.[1] ?? 0);
if (memFreeKb < 3 * 1024 * 1024) throw Error(`Resource gate: MemFree ${memFreeKb} KiB (need >3 GiB free)`);

const modules = {
  '@/lib/location/capture': `export async function requestLocation(){return {lat:3.15,lng:101.7,accuracy_m:12};}`,
  'next/navigation': `export const useRouter=()=>({refresh(){},push(){},replace(){}});`,
};

const entry = `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import ChooseVenueSheet from './src/components/places/ChooseVenueSheet.tsx';
const q=new URLSearchParams(location.search),locale=q.get('locale')??'en',startOpen=q.get('open')!=='0';
function App(){const [open,setOpen]=useState(startOpen),[picked,setPicked]=useState(null);
 return <><ChooseVenueSheet open={open} currentPlaceId={q.get('current')??'v-current'} point={{lat:3.15,lng:101.7}}
  onClose={()=>{window.__closed=true;setOpen(false);}} onPick={async venue=>{window.__picked=venue;setPicked(venue);}}
  onRemove={async()=>{window.__removed=true;}} />{picked&&<p id="picked">{picked.name}</p>}</>;}
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={locale} messages={locale==='ja'?ja:en} timeZone="UTC"><App/></NextIntlClientProvider>);`;

const bundle = await build({
  stdin: {contents: entry, resolveDir: root, loader: 'jsx'},
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  logLevel: 'error',
  alias: {'@': root + 'src'},
  define: {'process.env.NODE_ENV': '"production"', 'process.env': '{}'},
  plugins: [{
    name: 'stubs',
    setup(api) {
      api.onResolve({filter: /^@\/lib\/location\/capture$/}, () => ({path: 'capture', namespace: 'stub'}));
      api.onLoad({filter: /capture/, namespace: 'stub'}, () => ({contents: modules['@/lib/location/capture'], loader: 'js'}));
    },
  }],
});
const css = (await compile(fs.readFileSync(root + 'src/app/globals.css', 'utf8'), {base: root + 'src/app', onDependency() {}}))
  .build(new Scanner({sources: [{base: root + 'src', pattern: '**/*.{ts,tsx}', negated: false}]}).scan());

const jaLong1 = 'こめらく海鮮ごはんと和のスープ。渋谷地下街店';
const jaLong2 = 'ダーツカフェデルタ 渋谷店 DartsCafeDELTA 渋谷店';
const venue = (id, name, extra = {}) => ({
  id,
  name,
  category: 'cafe',
  address: '1 Test St',
  lat: 3.15,
  lng: 101.7,
  confidence: 0.9,
  source: 'meta',
  distance_m: 100 + id.length,
  ...extra,
});
const many = Array.from({length: 20}, (_, i) => venue(`v-${i}`, i === 0 ? 'Spillstone Coffee' : `Nearby Venue ${i + 1}`, {distance_m: 40 + i}));
many[0] = venue('v-current', 'Spillstone Coffee', {distance_m: 12});
const jaVenues = [
  venue('v-current', 'Spillstone Coffee'),
  venue('v-ja1', jaLong1),
  venue('v-ja2', jaLong2),
  ...Array.from({length: 17}, (_, i) => venue(`v-j${i}`, `店舗 ${i + 3}`, {distance_m: 50 + i})),
];

let nearbyHold = null;
let nearbyPayload = many;
let searchPayload = null;
let searchDelay = 0;

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://x');
  const send = (type, body, status = 200) => {
    response.writeHead(status, {'Content-Type': type});
    response.end(body);
  };
  if (url.pathname === '/app.js') return send('text/javascript', bundle.outputFiles[0].text);
  if (url.pathname === '/app.css') return send('text/css', css);
  if (url.pathname === '/api/venues/nearby') {
    if (nearbyHold) {
      nearbyHold.then(() => send('application/json', JSON.stringify({venues: nearbyPayload})));
      return;
    }
    return send('application/json', JSON.stringify({venues: nearbyPayload}));
  }
  if (url.pathname.startsWith('/api/venues/search')) {
    const respond = () => send('application/json', JSON.stringify({venues: searchPayload ?? []}));
    if (searchDelay) setTimeout(respond, searchDelay);
    else respond();
    return;
  }
  if (url.pathname !== '/') return send('text/plain', '', 404);
  const mealHost = url.searchParams.get('host') === 'meal';
  const mount = mealHost
    ? '<dialog open class="desktop-post-dialog fixed inset-0 m-auto overflow-visible rounded-[10px] bg-white p-0 text-text shadow-2xl"><div id="app"></div></dialog>'
    : '<div id="app"></div>';
  send('text/html', `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body>${mount}<script src="/app.js"></script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

const launchOpts = engine === 'chromium'
  ? {
    executablePath:
      process.env.TEST_CHROMIUM_EXECUTABLE ??
      '/home/opc/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell',
    args: ['--no-sandbox', '--renderer-process-limit=1'],
  }
  : {
    executablePath: process.env.TEST_FIREFOX_EXECUTABLE ?? '/home/opc/.cache/ms-playwright/firefox-1572/firefox/firefox',
  };
const browser = await (await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(launchOpts);

const shot = async (page, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, {recursive: true});
  await page.screenshot({path: `${shots}/${engine}-${name}.png`, fullPage: true});
};

const open = async (query, viewport, fixtures = {}) => {
  if ('nearbyHold' in fixtures) nearbyHold = fixtures.nearbyHold;
  else nearbyHold = null;
  if ('nearbyPayload' in fixtures) nearbyPayload = fixtures.nearbyPayload;
  else nearbyPayload = many;
  if ('searchPayload' in fixtures) searchPayload = fixtures.searchPayload;
  else searchPayload = null;
  searchDelay = fixtures.searchDelay ?? 0;
  const page = await browser.newPage({viewport});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => {
    window.__closed = false;
    window.__picked = null;
    window.__removed = false;
  });
  await page.goto(base + '?' + query);
  await page.locator('[data-sheet-panel]').waitFor({timeout: 15_000});
  return {page, errors};
};

const panelBox = page => page.locator('[data-sheet-panel]').boundingBox();
const fieldBox = page => page.locator('[data-venue-search]').boundingBox();
const cancelBtn = (page, locale) => page.getByRole('button', {name: locale === 'ja' ? 'キャンセル' : 'Cancel', exact: true});

try {
  for (const locale of ['en', 'ja']) {
    const venues = locale === 'ja' ? jaVenues : many;
    for (const [width, height, queryExtra] of [[390, 844, ''], [375, 553, ''], [1280, 900, ''], [1280, 600, '']]) {
      const {page, errors} = await open(`locale=${locale}${queryExtra}`, {width, height}, {nearbyPayload: venues});
      await page.locator('[data-venue-search]').waitFor();
      if (width >= 1024) {
        const panel = await panelBox(page);
        assert.ok(panel, 'desktop panel');
        assert.ok(Math.abs(panel.width - 440) < 2, `desktop width ${panel.width}`);
        assert.ok(panel.height <= 661, `desktop height ${panel.height}`);
        const radius = await page.locator('[data-sheet-panel]').evaluate(el => {
          const s = getComputedStyle(el);
          return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius, s.borderBottomRightRadius];
        });
        for (const r of radius) assert.ok(r === '20px', `radius ${r}`);
        const handleVisible = await page.locator('[data-sheet-panel] > div').first().evaluate(el => {
          const pill = el.querySelector('[aria-hidden="true"]');
          if (!pill) return false;
          const rect = pill.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1;
        });
        assert.equal(handleVisible, false, 'no drag handle on desktop');
        const centerX = await page.evaluate(() => innerWidth / 2);
        assert.ok(Math.abs(panel.x + panel.width / 2 - centerX) < 3, 'centred dialog');
      }
      if (width === 390 || width === 375) {
        const footer = cancelBtn(page, locale);
        await footer.waitFor();
        const footerBox = await footer.boundingBox();
        assert.ok(footerBox.height >= 47 && footerBox.height <= 49, `cancel height ${footerBox.height}`);
        const panel = await panelBox(page);
        assert.ok(footerBox.y + footerBox.height <= panel.y + panel.height + 1, 'footer visible before scroll');
        const gapBelow = panel.y + panel.height - (footerBox.y + footerBox.height);
        assert.ok(gapBelow >= 18 && gapBelow <= 26, `gap below cancel ${gapBelow}`);
        const where = page.getByRole('button', {name: locale === 'ja' ? /今いる場所/ : /Where I am now/});
        const whereBox = await where.boundingBox();
        assert.ok(whereBox && whereBox.height >= 50 && whereBox.height <= 54, `where row height ${whereBox?.height}`);
        const pin = where.locator('svg');
        assert.equal(await pin.count(), 1, 'pin in where row');
      }
      assert.deepEqual(errors, []);
      await shot(page, `nearby-${width}-${locale}`);
      await page.close();
    }
  }

  for (const [height, label] of [[900, 'tall'], [600, 'short']]) {
    const {page, errors} = await open('locale=en&host=meal', {width: 1280, height});
    await page.locator('[data-venue-search]').waitFor();
    const panel = await panelBox(page);
    const header = await page.locator('[data-sheet-panel] h2').boundingBox();
    assert.ok(panel && header, 'panel and header');
    assert.ok(header.y >= 0 && header.y < height - 40, `meal-over-home ${label}: header y=${header.y}`);
    assert.ok(Math.abs(panel.width - 440) < 2, `meal host width ${panel.width}`);
    assert.deepEqual(errors, []);
    await shot(page, `desktop-meal-host-${label}`);
    await page.close();
  }

  {// pinned header while list scrolls
    const {page, errors} = await open('locale=en', {width: 390, height: 844}, {nearbyPayload: many});
    const list = page.locator('[data-venue-sheet] .overflow-y-auto');
    await list.waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-venue-sheet] .overflow-y-auto');
      return el && el.scrollHeight > el.clientHeight + 8;
    });
    await list.evaluate(el => { el.scrollTop = 8; });
    assert.ok(await list.evaluate(el => el.scrollTop > 0), 'list scrolls');
    const before = await page.evaluate(() => {
      const field = document.querySelector('[data-venue-search]');
      const close = document.querySelector('[data-sheet-panel] button[aria-label]');
      const title = document.querySelector('[data-sheet-panel] h2');
      const box = n => n.getBoundingClientRect();
      return {field: box(field), close: box(close), title: box(title)};
    });
    await page.locator('[data-venue-sheet] .overflow-y-auto').evaluate(el => { el.scrollTop = 400; });
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => {
      const field = document.querySelector('[data-venue-search]');
      const close = document.querySelector('[data-sheet-panel] button[aria-label]');
      const title = document.querySelector('[data-sheet-panel] h2');
      const box = n => n.getBoundingClientRect();
      return {field: box(field), close: box(close), title: box(title)};
    });
    for (const key of ['field', 'close', 'title']) {
      assert.ok(Math.abs(before[key].y - after[key].y) < 1, `${key} moved on scroll`);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }

  for (const locale of ['en', 'ja']) {
    const {page, errors} = await open(`locale=${locale}`, {width: 390, height: 844}, {
      nearbyPayload: locale === 'ja' ? jaVenues : many,
    });
    await page.locator('[data-venue-search]').fill(locale === 'ja' ? 'コメ' : 'coffee');
    await page.waitForTimeout(400);
    searchPayload = locale === 'ja' ? jaVenues.slice(0, 3) : many.slice(0, 3);
    await page.locator('[data-venue-search]').fill(locale === 'ja' ? '渋谷' : 'nearby');
    await page.waitForTimeout(400);
    const sub = await page.locator('[data-venue-sheet] p').first().innerText();
    assert.ok(!sub.toLowerCase().includes('nearby places'), `subtitle during search: ${sub}`);
    if (locale === 'ja') assert.ok(sub.includes('あなただけ'));
    else assert.ok(sub.includes('Only you'));
    assert.deepEqual(errors, []);
    await shot(page, `search-${locale}`);
    await page.close();
  }

  {// remove confirm computed styles + outside safe area
    const {page, errors} = await open('locale=en', {width: 390, height: 844}, {nearbyPayload: many});
    await page.getByRole('button', {name: 'Remove place', exact: true}).first().click();
    const confirm = page.getByRole('button', {name: 'Remove place', exact: true}).last();
    const style = await confirm.evaluate(el => {
      const s = getComputedStyle(el);
      return [s.backgroundColor, s.color, s.borderTopWidth, s.fontSize, s.fontWeight];
    });
    assert.deepEqual(style, ['rgb(176, 42, 45)', 'rgb(255, 255, 255)', '0px', '15px', '600']);
    const rowButtons = page.locator('[data-venue-sheet] .rounded-card.border button');
    const boxes = await rowButtons.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
    assert.equal(boxes.length, 2);
    const panelRect = await page.locator('[data-venue-sheet] .rounded-card.border').evaluate(el => el.getBoundingClientRect());
    for (const box of boxes) {
      assert.ok(box.right <= panelRect.right + 1 && box.left >= panelRect.left - 1, 'remove row buttons inside card');
    }
    assert.ok(Math.abs(boxes[0].width - boxes[1].width) < 3, `equal button widths ${boxes[0].width} vs ${boxes[1].width}`);
    const narrow = await open('locale=en', {width: 375, height: 553});
    await narrow.page.getByRole('button', {name: 'Remove place', exact: true}).first().click();
    const narrowBoxes = await narrow.page.locator('[data-venue-sheet] .rounded-card.border button').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
    const narrowCard = await narrow.page.locator('[data-venue-sheet] .rounded-card.border').evaluate(el => el.getBoundingClientRect());
    assert.ok(narrowBoxes.every(b => b.right <= narrowCard.right - 1 && b.left >= narrowCard.left + 1), '375: both buttons inside remove card');
    await narrow.page.close();
    const panel = await panelBox(page);
    const card = await page.locator('[data-venue-sheet] .rounded-card.border').boundingBox();
    assert.ok(card && panel && card.y + card.height <= panel.y + panel.height - 18, 'safe gap below remove card');
    const sheetScroll = await page.locator('[data-sheet-panel]').evaluate(el => getComputedStyle(el).overflowY);
    assert.equal(sheetScroll, 'hidden', 'sheet panel does not scroll');
    assert.deepEqual(errors, []);
    await shot(page, 'remove-confirm');
    await page.close();
  }

  if (engine === 'chromium') {
    const {page} = await open('locale=ja', {width: 390, height: 844}, {nearbyPayload: jaVenues});
    await page.waitForTimeout(300);
    const jaNearby = await page.locator('[data-venue-sheet] [class*="text-balance"]').count();
    assert.ok(jaNearby >= 1, `JA nearby rows before splitPhrases (${jaNearby})`);
    const bad = await splitPhrases(page, '[data-venue-sheet] [class*="text-balance"]');
    assert.deepEqual(bad, [], `lonely JA chars: ${bad.join(', ')}`);
    searchPayload = jaVenues;
    await page.locator('[data-venue-search]').fill('渋谷');
    await page.waitForTimeout(500);
    const jaSearch = await page.locator('[data-venue-sheet] [class*="text-balance"]').count();
    assert.ok(jaSearch >= 1, `JA search rows before splitPhrases (${jaSearch})`);
    const bad2 = await splitPhrases(page, '[data-venue-sheet] [class*="text-balance"]');
    assert.deepEqual(bad2, [], `lonely JA chars search: ${bad2.join(', ')}`);
    await page.close();
  }

  {// keyboard: field stays above y=508 with 0/1/20 results
    for (const [label, results] of [['zero', []], ['one', [many[1]]], ['twenty', many]]) {
      const {page, errors} = await open('locale=en', {width: 390, height: 844}, {nearbyPayload: many});
      await page.evaluate(() => {
        const vv = window.visualViewport;
        Object.defineProperty(window, 'visualViewport', {
          configurable: true,
          value: {
            width: 390,
            height: 508,
            offsetTop: 0,
            offsetLeft: 0,
            scale: 1,
            addEventListener() {},
            removeEventListener() {},
          },
        });
        window.dispatchEvent(new Event('resize'));
        if (vv?.addEventListener) {
          /* keep layout listener happy */
        }
      });
      await page.locator('[data-venue-search]').focus();
      searchPayload = results;
      await page.locator('[data-venue-search]').fill('test');
      await page.waitForTimeout(450);
      const bottom = (await fieldBox(page))?.y + (await fieldBox(page))?.height;
      assert.ok(bottom < 508, `${label} field bottom ${bottom} vs 508`);
      const outline = await page.evaluate(() => {
        const panel = document.querySelector('[data-sheet-panel]');
        const s = getComputedStyle(panel);
        const field = document.querySelector('[data-venue-search]');
        return {
          width: s.outlineWidth,
          style: s.outlineStyle,
          searchFocused: document.activeElement === field,
        };
      });
      assert.equal(outline.searchFocused, true, 'search field focused');
      assert.ok(outline.width === '0px' || outline.style === 'none', `no outline on sheet (${outline.width}/${outline.style})`);
      assert.deepEqual(errors, []);
      await shot(page, `keyboard-${label}`);
      await page.close();
    }
  }

  {// cancel during search
    const {page, errors} = await open('locale=en', {width: 390, height: 844}, {
      nearbyPayload: many,
      searchPayload: many.slice(0, 2),
    });
    await page.locator('[data-venue-search]').fill('coffee');
    await page.waitForTimeout(400);
    await cancelBtn(page, 'en').click();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__closed), true);
    assert.equal(await page.evaluate(() => window.__picked), null);
    assert.deepEqual(errors, []);
    await page.close();
  }

  {// loading / none nearby shots
    let releaseHold;
    const hold = new Promise(resolve => { releaseHold = resolve; });
    const loading = await open('locale=en', {width: 390, height: 844}, {nearbyHold: hold, nearbyPayload: []});
    await shot(loading.page, 'loading');
    releaseHold();
    server.closeAllConnections();
    await loading.page.close();
    const none = await open('locale=en', {width: 390, height: 844}, {nearbyPayload: []});
    await none.page.waitForTimeout(500);
    await shot(none.page, 'none-nearby');
    await none.page.close();
  }

  console.log(`${engine}: ok`);
} finally {
  nearbyHold = null;
  server.closeAllConnections();
  await browser.close();
  server.close();
}