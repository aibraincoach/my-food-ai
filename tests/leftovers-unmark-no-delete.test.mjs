import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {DisplayError} from '../src/i18n/display-error.ts';

// #1732 (reviewer finding, confirmed on main): finishing "unmark leftovers"
// dispatches post-created for the meal, which the replacement listener took for
// "replacement photo attached" and deleted the pending old leftovers photo.
// An unmark (or a settled card) must never attach a replacement.
test('an unmark-leftovers request finishing while a replacement is pending never deletes a photo',async()=>{
 const window=new EventTarget(),slots=[],effects=[],timers=new Map();let cursor=0,deletes=0,patches=0,refreshes=0,nextTimer=0;
 const jsx=(type,props)=>({type,props}),translator=key=>key,router={refresh(){refreshes++;}};
 const hooks={useState(value){const i=cursor++;slots[i]??={value};return[slots[i].value,value=>{slots[i].value=typeof value==='function'?value(slots[i].value):value;}];},useRef(value){const i=cursor++;return slots[i]??={current:value};},useEffect(fn){cursor++;effects.push(fn);}};
 const noop=()=>null;
 const imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:()=>translator,useLocale:()=> 'en'},'next/navigation':{useRouter:()=>router},'@/i18n/display-error':{DisplayError},'@/i18n/format':{formatEnergy:String,formatNumber:(_locale,value)=>String(value)},'@/lib/nutrition/totals':{toNumber:Number,hasNutrientTrace:()=>false}};
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Carousel.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>imports[name]??new Proxy({default:noop},{get:(obj,key)=>obj[key]??noop}),window,CustomEvent,fetch:async(url,init)=>{assert.match(url,/media_id=old$/);
  if(init?.method==='PATCH'){patches++;return Response.json({ok:true});}
  assert.equal(init?.method,'DELETE');deletes++;return new Response(null,{status:204});},setTimeout:(fn,ms)=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id)});
 cursor=0;const tree=exports.default({slides:[{id:'food',url:'/food',kind:'photo'},{id:'old',url:'/old',kind:'photo',not_eaten:true}],caption:'Meal',postId:'post',modelCommentId:null,fingerprint:null,nutrition:null,items:[]});const cleanups=effects.map(fn=>fn());
 const nodes=node=>!node?[]:Array.isArray(node)?node.flatMap(nodes):typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 const buttons=()=>nodes(tree).filter(node=>node.type==='button');
 const replace=buttons().find(node=>node.props.children==='replacePhoto');assert.ok(replace,'replace photo button');
 replace.props.onClick({currentTarget:{closest:()=>({removeAttribute(){}})}});
 assert.equal(timers.size,0,'the replacement waits for the upload event, not a timer');
 const unmark=buttons().find(node=>node.props.children==='unmarkLeftovers');assert.ok(unmark,'unmark leftovers button');
 unmark.props.onClick({currentTarget:{closest:()=>({removeAttribute(){}})}});
 assert.equal(patches,0,'the unmark request waits for its bounded window');
 // Flush the unmark PATCH (the 6 s window fires).
 assert.equal(timers.size,1);const [id,fn]=timers.entries().next().value;timers.delete(id);fn();
 for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(patches,1,'the unmark request was sent once');
 assert.equal(deletes,0,'an unmark finishing must not attach a replacement or delete the old photo');
 assert.equal(refreshes,1,'the unmark still refreshes the page');
 // A settled card event for the meal must not attach a replacement either.
 window.dispatchEvent(new CustomEvent('post-created',{detail:{id:'post',post:{id:'post'}}}));
 window.dispatchEvent(new CustomEvent('post-ready',{detail:{id:'post'}}));
 for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(deletes,0,'a settled card event never deletes the pending leftovers photo');
 for(const cleanup of cleanups)cleanup?.();
});
