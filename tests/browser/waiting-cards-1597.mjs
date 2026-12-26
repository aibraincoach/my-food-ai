// #1597: draws the real waiting card in a real browser with 1 and with 20 waiting meals. A card that reads the clock
// while drawing makes React redraw until it stops the page (error 185); no test that only reads the source sees that.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> node tests/browser/waiting-cards-1597.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';

const root = new URL('../..', import.meta.url).pathname;
const engine = process.env.ONLY_ENGINE ?? 'chromium';
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import Lines from './src/components/WaitExpectationLines.tsx';
class Guard extends React.Component{state={};static getDerivedStateFromError(error){return{error}}render(){return this.state.error?<b id="crash">{String(this.state.error.message)}</b>:this.props.children}}
const q=new URLSearchParams(location.search),locale=q.get('locale');
const posts=Array.from({length:Number(q.get('meals'))},(_,i)=>({id:i,status:'processing',fail_reason:null,created_at:new Date(Date.now()-Number(q.get('waited'))*1000).toISOString(),photoUrl:'x',slides:[]}));
createRoot(document.getElementById('app')).render(<Guard><NextIntlClientProvider locale={locale} messages={locale==='ja'?ja:en} timeZone="UTC">{posts.map(post=><section key={post.id}><Lines post={post} page={q.get('page')==='1'}/></section>)}</NextIntlClientProvider></Guard>);`;
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'jsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', logLevel: 'error',
  // The waiting lines forget their numbers when someone else signs in; this page has no sign-in.
  plugins: [{ name: 'no-sign-in', setup(api) {
    api.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({ path: 'client', namespace: 'stand-in' }));
    api.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({ contents: 'export const createClient=()=>({auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}})' }));
  } }],
  alias: { '@': root + 'src' }, define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
});
let asked = 0;
const server = http.createServer((request, response) => {
  if (request.url === '/api/me/wait-stats') {
    asked += 1;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({
      photo: { kind: 'photo', count: 40, medianMs: 55_000, p90Ms: 170_000 }, typed: { kind: 'typed', count: 3, medianMs: 0, p90Ms: 0 }, hintsSeen: ['wait_tips'], mealCount: 9,
    }));
    return;
  }
  response.setHeader('Content-Type', request.url === '/app.js' ? 'text/javascript' : 'text/html');
  response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : '<!doctype html><meta charset="utf-8"><div id="app"></div><script src="/app.js"></script>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const playwright = await import(process.env.MFA_PLAYWRIGHT_MODULE);
const browser = await playwright[engine].launch(
  engine === 'chromium'
    ? { args: ['--no-sandbox'] }
    : engine === 'firefox'
      ? {
          executablePath:
            process.env.TEST_FIREFOX_EXECUTABLE ??
            '/home/opc/.cache/ms-playwright/firefox-1572/firefox/firefox',
        }
      : {},
);
try {
  for (const [locale, waited, words, own] of [
    // Home never says how long; the meal's own page does.
    ['en', 5, 'You can leave this screen. The meal still updates here by itself.', ''],
    ['en', 5, 'Usually about 1 minute right now. Most finish within 3 minutes.', '1'],
    ['en', 400, 'Taking longer than usual.', ''],
    ['ja', 5, 'いまは通常、約1分です。', '1'],
    ['ja', 400, 'いつもより時間がかかっています。', ''],
  ]) {
    for (const meals of [1, 20]) {
      asked = 0;
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?meals=${meals}&locale=${locale}&waited=${waited}&page=${own}`);
      await page.getByText(words).first().waitFor({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(1500);
      assert.equal(await page.locator('#crash').count(), 0, `${meals} waiting meals crashed the page`);
      assert.deepEqual(errors, []);
      assert.equal(await page.getByText(words).count(), meals, `${words} on every card`);
      if (!own) assert.equal(await page.getByText(/Usually about|通常、約/).count(), 0, 'no time on Home');
      assert.equal(asked, 1, 'the cards share one question about the usual time');
      await page.close();
      console.log(`${engine} ${locale} ${meals} waiting, ${waited} s: ok`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
