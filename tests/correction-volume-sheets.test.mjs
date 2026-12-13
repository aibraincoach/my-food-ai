import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';import ts from'typescript';import {createTranslator}from'next-intl';
import * as volumeBounds from'../src/lib/intake/correction-volume.ts';
import * as wine from'../src/lib/intake/wine-correction.ts';import * as drink from'../src/lib/intake/meal-drink-correction.ts';import {drinksFromItems}from'../src/lib/intake/drinks-from-items.ts';
const nodes=n=>!n?[]:Array.isArray(n)?n.flatMap(nodes):typeof n==='object'?[n,...nodes(n.props?.children)]:[];
function fixture(kind,locale){
 const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')),t=createTranslator({locale,messages,namespace:'postMenu'});
 const store=[],requests=[],jsx=(type,props)=>({type,props});let cursor=0,saved=0;
 const hooks={useState(initial){const i=cursor++;if(!(i in store))store[i]=typeof initial==='function'?initial():initial;return[store[i],value=>{store[i]=typeof value==='function'?value(store[i]):value;}];},useRef(initial){const i=cursor++;if(!(i in store))store[i]={current:initial};return store[i];}};
 const deps={'react':hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:()=>t},'./ui/Sheet':{Sheet:'Sheet'},'./ui/Field':{Field:'Field'},'./ui/Button':{Button:'Button'},'@/i18n/api-error-text':{useApiFailureText:()=>()=>{throw Error('No API refusal fixture');}},'@/lib/intake/correction-volume':volumeBounds,'@/lib/intake/wine-correction':wine,'@/lib/intake/meal-drink-correction':drink,'@/lib/intake/drinks-from-items':{drinksFromItems}};
 const exports={},file=kind==='wine'?'WineVolumeEditSheet':'MealDrinkEditSheet',code=ts.transpileModule(readFileSync(new URL('../src/components/'+file+'.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports','fetch',code)(name=>{assert.ok(name in deps,name);return deps[name];},exports,async(url,options)=>{requests.push({url,...options});return Response.json({ok:true});});
 const item={id:'item',name:kind==='wine'?'Estate Merlot':'Coffee',portion_text:'150 ml',portion_grams:150,food_category:kind==='wine'?'wine':'coffee',micronutrients:[{nutrientId:1057,value:20,basis:'portion'}]};
 const render=()=>{cursor=0;return exports.default({postId:'post',item,index:0,open:true,onClose(){},onSaved(){saved++;}});};
 return{render,requests,t,get saved(){return saved},setVolume(value){const fields=nodes(render()).filter(n=>n.type==='Field');const field=fields.find(n=>n.props.label===t('portionField'));field.props.onChange({target:{value:String(value)}});},async save(){nodes(render()).find(n=>n.type==='Button').props.onClick();await new Promise(setImmediate);},alerts(){return nodes(render()).filter(n=>n.props?.role==='alert').map(n=>n.props.children);}};
}
for(const locale of['en','ja'])for(const kind of['wine','drink']){
 for(const volume of[0.5,0,5001,Infinity,'invalid'])test(kind+' '+locale+' rejects '+volume+' with field validation and no request',async()=>{
  const f=fixture(kind,locale);f.setVolume(volume);await f.save();assert.deepEqual(f.alerts(),[f.t(kind==='wine'?'foodPortionRequired':'drinkCorrectionRequired')]);assert.equal(f.requests.length,0);assert.equal(f.saved,0);
 });
 for(const volume of[1,150.5,5000])test(kind+' '+locale+' sends '+volume+' and round-trips its correction',async()=>{
  const f=fixture(kind,locale);f.setVolume(volume);await f.save();assert.deepEqual(f.alerts(),[]);assert.equal(f.requests.length,1);assert.equal(f.requests[0].url,'/api/posts/post/comments');assert.equal(f.requests[0].method,'POST');const text=JSON.parse(f.requests[0].body).text;
  const decoded=kind==='wine'?wine.readWineCorrection(text):drink.readDrinkCorrection(text);assert.equal(decoded.ml,volume);assert.equal(decoded.index,0);assert.equal(f.saved,1);
 });
}
