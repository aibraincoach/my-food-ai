import {CAPTURE_NAMESPACES} from '../src/i18n/capture-scope.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createTranslator} from 'next-intl';
import {servingsMessageValues} from '../src/i18n/servings.ts';
import {onError,getMessageFallback} from '../src/i18n/strict.ts';
import {checkCaptureNamespaces} from '../scripts/check-capture-namespaces.mjs';
import {ESLint} from 'eslint';
const dict=Object.fromEntries(['en','ja'].map(locale=>[locale,JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'))]));
const translator=(locale,namespace)=>createTranslator({locale,messages:dict[locale][namespace],onError,getMessageFallback});

test('servings English is identical for every existing glyph/decimal form and Japanese keeps quantities',()=>{
 const en=translator('en','postMenu'),ja=translator('ja','postMenu');
 for(const [value,expected] of[[0,'0 servings'],[0.1,'0.1 servings'],[0.25,'¼ serving'],[0.33,'⅓ serving'],[0.5,'½ serving'],[0.67,'⅔ serving'],[0.75,'¾ serving'],[1,'1 serving'],[1.25,'1¼ servings'],[1.5,'1½ servings'],[2,'2 servings'],[2.1,'2.1 servings'],[12,'12 servings'],[50,'50 servings']]){
  const values=servingsMessageValues(value);
  assert.equal(en('servingAmount',values),expected);
  assert.equal(ja('servingAmount',values),values.amount+'食分');
 }
});
test('private correction headings are distinct from public comments and keep the count in both locales',()=>{
 for(const locale of['en','ja'])for(const count of[0,1,2]){
  const t=translator(locale,'thread'),p=translator(locale,'post');
  const label=t.rich('commentsCount',{count,amount:String(count),number:chunks=>chunks});
  assert.equal(t('mealComments'),locale==='en'?'Corrections':'修正');
  assert.equal(label,`${t('mealComments')} ${count}`);
  assert.equal(p('showAll',{count,amount:String(count)}),locale==='en'?`Show all ${count}`:`すべて表示（${count}）`);
  assert.equal(translator(locale,'postMenu')('servingAmount',{count,amount:String(count)}),locale==='en'?`${count} ${count===1?'serving':'servings'}`:`${count}食分`);
 }
});
test('drink totals retain exact base sentence and unknown qualifier in all four combinations',()=>{
 for(const alcoholState of['other','present'])for(const unavailableState of['other','yes']){
  const values={ml:'750',mlState:'known',caffeine:'80',caffeineState:'known',alcohol:'14',alcoholState,unavailableState};
  const en=translator('en','postMenu')('drinkTodaySummary',values),ja=translator('ja','postMenu')('drinkTodaySummary',values);
  assert.equal(en,'Today: 750 ml from drinks · 80 mg caffeine'+(alcoholState==='present'?' · 14 g alcohol':'')+(unavailableState==='yes'?' · alcohol unavailable':''));
  assert.equal(ja,'今日：飲み物から 750 ml · カフェイン 80 mg'+(alcoholState==='present'?' · アルコール 14 g':'')+(unavailableState==='yes'?' · アルコール量は不明':''));
 }
});
for(const missing of['post','postMenu','thread'])test('source graph rejects missing reading namespace '+missing,()=>{
 const supplied=CAPTURE_NAMESPACES.filter(namespace=>namespace!==missing);
 assert.throws(()=>checkCaptureNamespaces(undefined,undefined,supplied),new RegExp('Missing capture-provider namespace '+missing+' for'));
});
test('every top-level source area rejects a planted visible literal',async()=>{
 const eslint=new ESLint();
 for(const filePath of ['src/app/i18n-probe.tsx','src/components/i18n-probe.tsx','src/lib/i18n-probe.ts']){
  const [result]=await eslint.lintText("function probe(){setError('Untranslated fixed failure');}",{filePath});
  assert.ok(result.messages.some(message=>message.ruleId==='messages/no-fixed-text'),filePath);
 }
});
