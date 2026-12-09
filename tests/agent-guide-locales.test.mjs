import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {agentGuideParts} from '../src/lib/agents/guide.ts';
import GuideContentExport from '../src/app/agents/guide/GuideContent.tsx';
import GuideMarkdownExport from '../src/app/agents/guide/GuideMarkdown.tsx';
import {GET} from '../src/app/agents/guide.md/route.ts';
const GuideContent=typeof GuideContentExport==='function'?GuideContentExport:GuideContentExport.default;
const GuideMarkdown=typeof GuideMarkdownExport==='function'?GuideMarkdownExport:GuideMarkdownExport.default;
test('English guide renders its canonical source once, unchanged by localization',async()=>{
 const source=await fs.readFile(new URL('../docs/agents.md',import.meta.url),'utf8'),parts=await agentGuideParts('en');assert.deepEqual(parts,[{language:'en',source}]);
 const html=renderToStaticMarkup(createElement(GuideContent,{parts}));assert.ok(html.includes('lang="en"'));assert.equal(html.match(/>Use with ChatGPT<\/h2>/g)?.length,1);assert.ok(html.includes(renderToStaticMarkup(createElement(GuideMarkdown,{source}))));
});
test('Japanese guide substitutes exactly one Japanese section, with the rest still English',async()=>{
 const parts=await agentGuideParts('ja'),ja=await fs.readFile(new URL('../docs/agents.ja.md',import.meta.url),'utf8');
 assert.equal(parts.filter(p=>p.language==='ja').length,1);assert.equal(parts.find(p=>p.language==='ja').source,ja);
 const html=renderToStaticMarkup(createElement(GuideContent,{parts}));assert.equal(html.match(/>ChatGPT で使う<\/h2>/g)?.length,1);assert.equal(html.includes('>Use with ChatGPT</h2>'),false);assert.ok(html.includes('lang="ja"'));assert.ok(html.includes('>Connection</h2>'));assert.ok(html.includes('Only me'));assert.ok(html.includes('投稿、修正'));assert.doesNotMatch(ja,/mfa_live_[A-Za-z0-9]{8,}/);
});
test('Markdown endpoint remains byte-identical to canonical English source',async()=>{
 assert.equal(await(await GET()).text(),await fs.readFile(new URL('../docs/agents.md',import.meta.url),'utf8'));
});
