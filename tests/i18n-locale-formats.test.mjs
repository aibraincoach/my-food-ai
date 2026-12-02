import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectLocaleFormats,checkLocaleFormats} from '../scripts/check-locale-formats.mjs';
for(const [name,source] of [
 ['fixed number locale',`new Intl.NumberFormat('en-US').format(1200)`],
 ['fixed date locale',`date.toLocaleDateString("en-US")`],
 ['number without locale','amount.toLocaleString()'],
 ['date without locale','date.toLocaleDateString()'],
 ['time without locale','date.toLocaleTimeString()'],
 ['unmarked English writer',"const locale='en';"],
 ['Intl number without locale','new Intl.NumberFormat().format(2)'],
 ['Intl date without locale','Intl.DateTimeFormat().format(date)'],
 ['undefined method locale','amount.toLocaleString(undefined)'],
 ['undefined Intl locale',"new Intl.DateTimeFormat(undefined,{year:'numeric'}).format(date)"],
 ['fixed en',"new Intl.NumberFormat('en').format(2)"],
 ['fixed en-GB',"date.toLocaleDateString('en-GB')"],
 ['object locale',"render({locale:'en'})"],
 ['const wrapper',"const locale=('en' as const);"],
 ['parameter default',"function render(locale='en'){}"],
 ['destructured parameter',"function render({locale='en'}={}){}"],
 ['aliased destructured locale',"const {locale: selected='en'}=props;"],
 ['fixed formatter wrapper',"new Intl.NumberFormat(('en-GB' as const)).format(2)"],
 ['fixed US wrapper',"new Intl.NumberFormat(('en-US' as const)).format(2)"],
 ['fixed JSX locale','const card=<ResultsCard locale="en"/>;']
])test('format guard rejects '+name,()=>assert.equal(inspectLocaleFormats(source,source.includes('<ResultsCard')?'src/lib/probe.tsx':'src/lib/probe.ts').failures.length,1));
test('active locale and explicit contracts remain allowed',()=>{
 assert.deepEqual(inspectLocaleFormats('amount.toLocaleString(locale); date.toLocaleTimeString(locale);','src/lib/probe.ts').failures,[]);
 assert.deepEqual(inspectLocaleFormats("new Intl.NumberFormat('en-US')",'src/i18n/format.ts').failures,[]);
 const result=inspectLocaleFormats("// Stored reply boundary #1219\nconst locale='en';",'src/lib/probe.ts');assert.equal(result.failures.length,1,'a comment alone cannot exempt new fixed-English code');
});
test('all source files obey locale boundaries; list each allowed English writer',()=>{
 const result=checkLocaleFormats();for(const row of result.allowed)console.log(JSON.stringify(row));assert.deepEqual(result.failures,[]);
});

test('allowlisted timezone and machine uses cannot exempt rendered dates',()=>{
 const zone=inspectLocaleFormats('Intl.DateTimeFormat().resolvedOptions().timeZone','src/components/LocalTimeZone.tsx');
 assert.deepEqual(zone.failures,[]);assert.ok(zone.allowed[0].reason.length>10);
 assert.equal(inspectLocaleFormats('Intl.DateTimeFormat().format(date)','src/components/LocalTimeZone.tsx').failures.length,1);
 assert.equal(inspectLocaleFormats("new Intl.DateTimeFormat('en').format(date)",'src/lib/posts/days.ts').failures.length,1);
});
