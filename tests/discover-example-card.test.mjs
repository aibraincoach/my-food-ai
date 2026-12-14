import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source=ts.transpileModule(readFileSync(new URL('../src/components/social/Discover.tsx',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

function nodes(node){
  if(Array.isArray(node))return node.flatMap(nodes);
  return node?.props?[node,...nodes(node.props.children)]:[];
}
function renderCard(example){
  const meal={id:'fixture-meal',example,handle:'fixture',items:[],photos:[{url:'/p/fixture.webp'}]};
  const exports={};
  const jsx=(type,props)=>({type,props});
  const deps={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    'react':{
      useState:initial=>[initial&&typeof initial==='object'&&'items' in initial
        ?{...initial,items:[meal],loaded:true}:initial,()=>{}],
      useCallback:fn=>fn,
      useEffect:()=>{},
    },
    'next/link':{default:'link'},
    'next-intl':{useLocale:()=> 'en',useTranslations:()=>key=>key},
    '@/components/LocalTime':{LocalTime:'time'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/lib/ui/use-desktop':{useDesktop:()=>false},
    '@/lib/auth/shared-return':{withSharedReturn:path=>path},
    '@/lib/cancellation':{},
    '@/lib/nutrition/totals':{sumNutrition:()=>null,formatTotalEnergy:()=>420},
    '@/lib/social/follow-onboarding':{},
    './MealReactions':{default:'meal-reactions'},
  };
  vm.runInNewContext(source,{exports,require(name){
    if(name in deps)return deps[name];
    if(name.startsWith('@/components/'))return {default:name};
    throw Error('Unexpected Discover dependency '+name);
  }});
  const root=exports.default({initialTab:'meals',signedIn:true});
  const card=nodes(root).find(node=>node.props.meal===meal);
  return nodes(card.type(card.props));
}

test('Discover example meals keep the meal photo and energy without engagement controls',()=>{
  const card=renderCard(true);
  assert.ok(card.some(node=>node.type==='img'&&node.props.src==='/p/fixture.webp'));
  assert.ok(card.some(node=>node.props.children===420));
  assert.ok(!card.some(node=>node.type==='meal-reactions'));
});

test('Discover regular meals keep the engagement controls',()=>{
  assert.ok(renderCard(false).some(node=>node.type==='meal-reactions'));
});
