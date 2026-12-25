import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createTranslator,createFormatter} from 'next-intl';
import {machineMessage} from '../src/i18n/machine-messages.ts';import {renderFailureMessage} from '../src/i18n/failure-code.ts';import {DisplayError} from '../src/i18n/display-error.ts';
const catalog=Object.fromEntries(['en','ja'].map(locale=>[locale,JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'))]));
const changes=JSON.parse(fs.readFileSync(new URL('./fixtures/ja-failure-terms.json',import.meta.url),'utf8'));
for(const row of changes)test('adopted terminology: '+row.key,()=>{
 const [ns,key]=row.key.split('.');assert.equal(catalog.ja[ns][key],row.after);assert.equal(catalog.en[ns][key],row.en);
 assert.deepEqual([...row.ja.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]),[...row.after.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]));
 if(ns==='api'){assert.equal(machineMessage(key),row.en);const api=createTranslator({locale:'ja',namespace:'api',messages:catalog.ja,onError:e=>{throw e}});assert.equal(renderFailureMessage(key,undefined,{api,capture:()=>{throw Error('Wrong namespace')}}),row.after);}
});
test('labels, barcodes, camera and wine retain visual-reading terminology',()=>{
 assert.equal(catalog.ja.capture.the_label_could_not_be_read_try,'ラベルを読み取れませんでした。もう一度お試しください。');
 assert.equal(catalog.ja.capture.the_serving_weight_or_volume_could_not,'1食分の重量または容量を読み取れませんでした');
 assert.equal(catalog.ja.capture.error_7f3988fea3b6,'ラベルを読み取れませんでした。');
 assert.equal(catalog.ja.api.route_80f004ed235a,'栄養成分表示を読み取れませんでした。もう一度お試しください。');
 assert.equal(catalog.ja.support.cameraNotReadable,'カメラを使用できません（使用中、または読み取り不可）');
});
const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
const nodes=n=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(nodes):[n,...nodes(n.props?.children)];
const text=n=>typeof n==='string'?n:typeof n==='number'?String(n):!n?'':Array.isArray(n)?n.map(text).join(''):text(n.props?.children);
function mount(path,locale,props,mocks,fetchFixture=()=>{throw Error('No real request allowed')}){const state=[];let hook=0;
 const intl={useTranslations:namespace=>createTranslator({locale,namespace,messages:catalog[locale],onError:e=>{throw e}}),useFormatter:()=>createFormatter({locale,timeZone:'UTC',onError:e=>{throw e}})};
 const source=fs.readFileSync(new URL(path,import.meta.url),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,exports={};
 vm.runInNewContext(compiled,{exports,fetch:fetchFixture,require(name){if(name==='next-intl')return intl;if(name==='react/jsx-runtime')return jsx;if(name==='react')return{useState:initial=>{const i=hook++;if(!(i in state))state[i]=initial;return[state[i],v=>state[i]=typeof v==='function'?v(state[i]):v]}};if(name in mocks)return mocks[name];if(name==='@/lib/auth/fetch-as')return{fetchAs:(_person,...request)=>fetchFixture(...request)};if(name==='@/lib/auth/stored-session-owner')return{storedSessionOwner:()=>'a'};if(name.startsWith('@/components/ui/')){const part=name.split('/').at(-1);return{[part]:part}};throw Error('Unexpected UI import '+name)}});
 return()=>{hook=0;return exports.default(props)};
}
const turn=()=>new Promise(r=>setImmediate(r));
for(const locale of ['en','ja'])test('actual support report read failure shows the data-read term in '+locale,async()=>{
 let previews=0;const render=mount('../src/components/support/FreezeReport.tsx',locale,{}, {'@/lib/diagnostics/recorder':{previewReport:async()=>{previews++;throw Error('scripted local read failure')}},'@/lib/diagnostics/labels':{eventLabel:()=>{throw Error('No report')},permissionKey:{}}});
 nodes(render()).find(n=>n.type==='button').props.onClick();await turn();
 const alerts=nodes(render()).filter(n=>n.props?.role==='alert');assert.equal(previews,1);assert.equal(alerts.length,1);assert.equal(text(alerts[0]),locale==='en'?'The technical history could not be read. Nothing was sent.':'技術的な履歴を読み込めませんでした。何も送信されていません。');
});
for(const locale of ['en','ja'])test('actual correction-save failure shows the single correction term in '+locale,async()=>{
 let saves=0;const props={product:{name:'Product',gtin:'012345678905',basisUnit:'ml',packageWeight:'250 ml',servingSize:250,source:'own',per100g:{calories:42,protein_g:0,carbs_g:10,fat_g:0,fibre_g:0,sugar_g:10,sodium_mg:0}},onClose(){},onSaved(){throw Error('Not saved')}};
 const render=mount('../src/components/CorrectProductSheet.tsx',locale,props,{'@/i18n/display-error':{DisplayError},'@/i18n/api-error-text':{useApiFailureText:()=>()=>{throw Error('No API response in this fixture')}},'@/lib/fdc/gtin':{formatGtin:x=>x}},async(url,options)=>{saves++;assert.equal(url,'/api/barcode/012345678905/correction');assert.equal(options.method,'PUT');assert.equal(JSON.parse(options.body).name,'Changed');throw Error('scripted local save failure');});
 nodes(render()).find(n=>n.props?.['data-correct-product-name']).props.onChange({target:{value:'Changed'}});
 const button=nodes(render()).find(n=>n.type==='Button');assert.equal(button.props.disabled,false);button.props.onClick();await turn();
 const alerts=nodes(render()).filter(n=>n.props?.role==='alert');assert.equal(saves,1);assert.equal(alerts.length,1);assert.equal(text(alerts[0]),locale==='en'?'The correction could not be saved.':'修正内容を保存できませんでした。');
});
