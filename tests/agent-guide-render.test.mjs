import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
const GuideMarkdown=createRequire(import.meta.url)('../src/app/agents/guide/GuideMarkdown.tsx').default;
import {GET} from '../src/app/agents/guide.md/route.ts';
import {readAgentGuide} from '../src/lib/agents/guide.ts';
test('public Markdown response is the repository source without credentials or account data',async()=>{
 const response=await GET(),source=await readAgentGuide();
 assert.equal(response.status,200);assert.match(response.headers.get('Content-Type'),/^text\/markdown/);
 assert.equal(await response.text(),source);assert.doesNotMatch(source,/mfa_live_[A-Za-z0-9]{8,}/);
});
test('guide renders the current Markdown as readable headings and code, with schema metadata hidden',async()=>{
 const html=renderToStaticMarkup(createElement(GuideMarkdown,{source:await readAgentGuide()}));
 for(const name of ['log_meal','list_meals','get_meal','correct_meal'])assert.ok(html.includes('>'+name+'</h2>'));
 assert.match(html,/<h1[^>]*>Connect an agent<\/h1>/);assert.match(html,/<pre[^>]*data-language="json"/);
 assert.ok(!html.includes('```'));assert.ok(!html.includes('json schema'));
 assert.doesNotMatch(html,/mfa_live_[A-Za-z0-9]{8,}/);
});
test('the Markdown renderer escapes raw markup and does not execute documentation',()=>{
 const html=renderToStaticMarkup(createElement(GuideMarkdown,{source:'# Safe\n\n<script>alert(1)</script>\n\n```json schema\n{"x":"<img src=x onerror=alert(1)>"}\n```\n'}));
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));
 assert.throws(()=>renderToStaticMarkup(createElement(GuideMarkdown,{source:'```json\nmissing end'})),/Unclosed/);
});
test('unsupported guide Markdown fails visibly instead of silently rendering literal syntax',()=>{
 for(const source of ['#### Unsupported heading','| A | B |','1. A numbered item','[A link](https://example.invalid)'])assert.throws(()=>renderToStaticMarkup(createElement(GuideMarkdown,{source})),/Unsupported guide markup/);
 // The same characters are valid literal text inside a fenced code example.
 assert.doesNotThrow(()=>renderToStaticMarkup(createElement(GuideMarkdown,{source:'```text\n| A | B |\n1. Literal text\n```'})));
});
