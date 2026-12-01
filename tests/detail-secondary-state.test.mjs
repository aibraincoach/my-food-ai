import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';
// Exercise the real provider across committed renders, without a DOM/server or timing simulation.
function provider(){
 let slots=[],index=0,layouts=[];
 const react={createContext:()=>({Provider:'provider'}),useContext:()=>null,useEffect(){},useCallback:fn=>fn,useLayoutEffect:fn=>layouts.push(fn),useRef:value=>{const i=index++;return slots[i]??(slots[i]={current:value});},useState:value=>{const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],next=>{slots[i]=next;}];}};
 const code=ts.transpileModule(readFileSync(new URL('../src/components/DetailSecondary.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 vm.runInNewContext(code,{exports,require(name){if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};if(name==='next-intl')return{useTranslations:()=>()=>''};throw Error(name);}});
 return{render(token){index=0;layouts=[];const node=exports.DetailSecondaryProvider({token,children:'mounted detail'});for(const run of layouts)run();return node.props.value;}};
}
test('same-post refresh retains published secondary data; old streams cannot replace a newer snapshot',()=>{
 const p=provider(),first={isDrink:false,items:[{name:'Rice',maskUrl:'mask-a'}]},second={isDrink:false,items:[{name:'Rice',maskUrl:'mask-b'}]};
 let view=p.render('a');assert.equal(view.data,null);view.publish('a',first);view=p.render('a');assert.equal(view.data,first);
 view=p.render('b');assert.equal(view.data,first,'classification and items stay present, so Thread keeps the same composer and its draft');
 view.publish('a',{isDrink:true,items:[]});assert.equal(p.render('b').data,first,'late superseded stream is rejected while b is pending');
 view.publish('b',second);view=p.render('b');assert.equal(view.data,second);view.publish('a',first);assert.equal(p.render('b').data,second,'late a cannot erase b');
 assert.equal(provider().render('another-post').data,null,'a fresh keyed provider starts visibly loading');
});
