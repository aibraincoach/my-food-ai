// Grouped delete confirmation sheet at 390x844 for #1917 evidence (EN/JA).
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const repo = process.cwd();
const out = process.env.GROUPED_DELETE_SCREENSHOT_OUT;
if (!out || !path.isAbsolute(out)) throw Error('GROUPED_DELETE_SCREENSHOT_OUT must be an absolute directory');

await fs.mkdir(out, {recursive: true});

const {build} = await import(path.join(repo, 'node_modules/esbuild/lib/main.js'));
const {compile} = await import(path.join(repo, 'node_modules/@tailwindcss/node/dist/index.mjs'));

const post = {
  id: '12231000-0000-4000-8000-000000000011',
  caption: 'Lunch',
  eaten_at: '2026-12-02T12:00:00.000Z',
  items: [{id: 'i1', name: 'Rice'}],
  group: {id: 'g1', postIds: ['p1', 'p2', 'p3']},
};

const stubs = {
  'next-intl': `import{createTranslator}from'use-intl/core';
export function useLocale(){return window.__locale;}
export function useTranslations(namespace){return createTranslator({locale:window.__locale,messages:window.__messages,namespace});}`,
  'next/navigation': `export function useRouter(){return{replace(){},refresh(){}};}
export function usePathname(){return'/';}`,
  '@/i18n/display-error': `export class DisplayError extends Error{}`,
  '@/i18n/format': `export function formatDate(locale,date,tz,opts){return opts?.weekday==='long'?'Tuesday':'Tue';}
export function formatEnergy(locale,kcal){return kcal+' kcal';}`,
  '@/lib/nutrition/totals': `export function sumNutrition(items){return{calories:items.length?420:0};}`,
  '@/lib/ui/modal': `export const MODAL_LAYER='z-[70]';
export function modalReturnTarget(el){return{trigger:el};}
export function openModalFocus(el,opts){return{release(){}};}`,
  '@/lib/ui/scroll-lock': `export function lockBodyScroll(){return()=>{};}`,
  '@/components/UndoToast': `export default function UndoToast(){return null;}`,
  '@/components/ui/Icon': `export function Icon(){return null;}`,
};

const bundleIn = `import React from'react';
import {createRoot}from'react-dom/client';
import DeletePostSheet from'${repo}/src/components/DeletePostSheet.tsx';
window.__openGroupedDelete=()=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id:'${post.id}',post:window.__post}}));
createRoot(document.getElementById('app')).render(<DeletePostSheet/>);`;

await build({
  absWorkingDir: repo,
  nodePaths: [repo + '/node_modules'],
  stdin: {contents: bundleIn, loader: 'jsx', resolveDir: repo},
  bundle: true,
  platform: 'browser',
  outfile: out + '/sheet.js',
  define: {'process.env.NODE_ENV': '"production"'},
  plugins: [{
    name: 'fixture',
    setup(api) {
      api.onResolve({filter: /.*/}, (a) => (Object.hasOwn(stubs, a.path) ? {path: a.path, namespace: 'fixture'} : null));
      api.onLoad({filter: /.*/, namespace: 'fixture'}, (a) => ({contents: stubs[a.path], loader: 'jsx', resolveDir: repo}));
    },
  }],
});

const scanFiles = ['src/components/DeletePostSheet.tsx', 'src/components/ui/Sheet.tsx'];
const candidates = new Set();
for (const file of scanFiles) {
  for (const match of (await fs.readFile(repo + '/' + file, 'utf8')).matchAll(/className="([^"]+)"/g)) {
    for (const name of match[1].split(/\s+/)) candidates.add(name);
  }
}
const css = await compile(await fs.readFile(repo + '/src/app/globals.css', 'utf8'), {base: repo + '/src/app', onDependency() {}});
await fs.writeFile(out + '/sheet.css', css.build([...candidates]));

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/sheet.js' || u.pathname === '/sheet.css') {
    res.setHeader('content-type', u.pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(await fs.readFile(out + u.pathname));
    return;
  }
  const locale = u.searchParams.get('lang') === 'ja' ? 'ja' : 'en';
  const messages = JSON.parse(await fs.readFile(repo + '/messages/' + locale + '.json', 'utf8'));
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/sheet.css">
<style>html{height:844px}body{margin:0;min-height:844px;background:oklch(0.97 0.005 85)}</style>
<div id="app"></div>
<script>window.__locale='${locale}';window.__messages=${JSON.stringify(messages)};window.__post=${JSON.stringify(post)};</script>
<script src="/sheet.js"></script>
<script>window.addEventListener('load',()=>{window.__openGroupedDelete();});</script>`);
});

const port = 64771;
await new Promise((r) => server.listen(port, '127.0.0.1', r));

const {chromium} = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const executablePath = process.env.TEST_CHROMIUM_EXECUTABLE ?? '/usr/bin/chromium-browser';
const browser = await chromium.launch({executablePath, args: ['--no-sandbox']});
try {
  for (const locale of ['en', 'ja']) {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, locale: locale === 'ja' ? 'ja-JP' : 'en-US', deviceScaleFactor: 3});
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/?lang=${locale}`, {waitUntil: 'load'});
    await page.getByRole('dialog').waitFor();
    const title = locale === 'en' ? 'Delete this meal?' : 'この食事を削除しますか？';
    await page.getByRole('heading', {name: title, exact: true}).waitFor();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({path: path.join(out, `1917-grouped-delete-${locale}-390x844.png`), fullPage: false});
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}

console.log(JSON.stringify({ok: true, out, files: ['1917-grouped-delete-en-390x844.png', '1917-grouped-delete-ja-390x844.png']}));