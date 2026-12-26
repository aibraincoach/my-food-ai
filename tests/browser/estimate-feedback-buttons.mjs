// Press thumbs on EstimateFeedbackRow in a bundled fixture (#1597 D2).
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const repo = process.cwd();
const out = process.env.WAIT1597_OUT;
const engine = process.env.ONLY_ENGINE ?? 'chromium';
if (process.env.MFA_TEST_DISPOSABLE !== '1' || !out || !path.isAbsolute(out)) {
  throw Error('WAIT1597_OUT with MFA_TEST_DISPOSABLE=1 required');
}
await fs.mkdir(out, { recursive: true });

const { build } = await import(path.join(repo, 'node_modules/esbuild/lib/main.js'));
const stub = {
  'next-intl': `import {createTranslator} from 'use-intl/core';export function useTranslations(namespace){return createTranslator({locale:'en',messages:window.__messages,namespace});}`,
  'next/navigation': `export function useRouter(){return{push(){},refresh(){},prefetch(){}};}`,
  '@/lib/client/feedback-batch': `export async function requestFeedback(){return null;}`,
  '@/lib/client/tab-return': `export function onTabReturn(){return ()=>{};}`,
  '@/lib/posts/feedback': `export class StaleFeedbackError extends Error{};export async function sendFeedback(){return {ok:true};}`,
  '@/lib/posts/feedback-optimistic': `export async function saveFeedbackOptimistically({save,select,next}){await save();select(next);}`,
  '@/lib/posts/feedback-errors': `export function subscribeFeedbackErrors(){return ()=>{};}export function hasFeedbackError(){return false;}export function feedbackSavePending(){return false;}export async function saveFeedbackRevision(_r,work){await work();}`,
  '@/components/ui/Icon': `export function Icon(){return null;}`,
  '@/components/EstimateFeedbackSheet': `export default function EstimateFeedbackSheet({open}){window.__sheetOpen=open;return open?<div data-sheet-open/>:null;}`,
  '@/components/DeferredPrefetchLink': `export default function Link({ children, ...props }) { return React.createElement('a', props, children); }`,
  'next/link': `export default function Link({ children, ...props }) { return React.createElement('a', props, children); }`,
};
const entry = `import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import EstimateFeedbackRow from '${repo}/src/components/EstimateFeedbackRow.tsx';
import en from '${repo}/messages/en.json';
window.__messages=en;
window.__clicks=[];
function Harness(){
  return <EstimateFeedbackRow postId='11111111-1111-4111-8111-111111111111' modelCommentId='22222222-2222-4222-8222-222222222222' fingerprint='${'a'.repeat(32)}'/>;
}
createRoot(document.getElementById('app')).render(<Harness/>);`;

await build({
  absWorkingDir: repo,
  nodePaths: [repo + '/node_modules'],
  stdin: { contents: entry, loader: 'jsx', resolveDir: repo },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  outfile: out + '/feedback.js',
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [
    {
      name: 'fixture',
      setup(api) {
        api.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(stub, args.path) ? { path: args.path, namespace: 'fixture' } : null,
        );
        api.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: stub[args.path],
          loader: 'jsx',
          resolveDir: repo,
        }));
      },
    },
  ],
});

const server = http.createServer(async (req, res) => {
  const name = req.url?.split('?')[0] ?? '/';
  if (name === '/feedback.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(await fs.readFile(out + '/feedback.js'));
    return;
  }
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><div id="app"></div><script src="/feedback.js"></script>');
});
const port = await new Promise((resolve, reject) => {
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

const playwright = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await playwright.chromium.launch({
  executablePath:
    process.env.TEST_CHROMIUM_EXECUTABLE ??
    '/home/opc/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell',
  args: ['--no-sandbox', '--renderer-process-limit=1'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message ?? String(error)));
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForSelector('text=Was this estimate right', { timeout: 5000 });
assert.equal(errors.length, 0, errors.join('; '));
const accept = page.getByRole('button', { name: 'Accept analysis' });
await accept.waitFor({ state: 'visible', timeout: 5000 });
await accept.click();
assert.equal(await accept.getAttribute('aria-pressed'), 'true');
await page.getByRole('button', { name: 'Correct analysis' }).click();
await page.waitForFunction(() => window.__sheetOpen === true, null, { timeout: 5000 });
await browser.close();
server.close();