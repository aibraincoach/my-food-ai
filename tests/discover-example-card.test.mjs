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
function fixture(example){
  const meal={id:'fixture-meal',example,handle:'fixture',items:[],photos:[{url:'/p/fixture.webp'}],follow_state:'none'};
  const person={handle:meal.handle,meal_count:1,photos:[],follow_state:null};
  const exports={},rootState=[],requests=[];
  let activeState,index,pages=0;
  const jsx=(type,props)=>({type,props});
  const deps={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    'react':{
      useState(initial){
        const slots=activeState,slot=index++;
        if(!(slot in slots)){
          slots[slot]=initial&&typeof initial==='object'&&'items' in initial
            ?{...initial,items:[pages++===0?meal:person],loaded:true}
            :typeof initial==='function'?initial():initial;
        }
        return [slots[slot],update=>{slots[slot]=typeof update==='function'?update(slots[slot]):update;}];
      },
      useCallback:fn=>fn,
      useEffect:()=>{},
    },
    'next/link':{default:'link'},
    'next-intl':{useLocale:()=> 'en',useTranslations:()=>key=>key},
    '@/components/LocalTime':{LocalTime:'time'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/lib/ui/use-desktop':{useDesktop:()=>true},
    '@/lib/auth/shared-return':{withSharedReturn:path=>path},
    '@/lib/cancellation':{abortSignals:{timeout:()=>undefined}},
    '@/lib/nutrition/totals':{sumNutrition:()=>null,formatTotalEnergy:()=>420},
    '@/lib/social/follow-onboarding':{followResult:value=>value},
    './MealReactions':{default:'meal-reactions'},
  };
  vm.runInNewContext(source,{exports,fetch:async(url,{body})=>{
    assert.equal(url,'/api/social/follow');
    requests.push(JSON.parse(body));
    return {ok:true,json:async()=>({result:'pending'})};
  },require(name){
    if(name in deps)return deps[name];
    if(name.startsWith('@/components/'))return {default:name};
    throw Error('Unexpected Discover dependency '+name);
  }});
  function render(component,props,slots=[]){
    activeState=slots;
    index=0;
    return nodes(component(props));
  }
  function row(item){
    const root=render(exports.default,{initialTab:'meals',signedIn:true},rootState);
    const card=root.find(node=>node.props.meal===item||node.props.person===item||
      node.props.meal?.id===meal.id&&item===meal||node.props.person?.handle===person.handle&&item===person);
    return render(card.type,card.props);
  }
  function followButton(item){
    const control=row(item).find(node=>node.props.handle===meal.handle&&typeof node.props.signedIn==='boolean');
    return render(control.type,control.props).find(node=>node.type==='button');
  }
  return {meal,person,requests,row,followButton};
}

function renderCard(example){
  const rendered=fixture(example);
  return rendered.row(rendered.meal);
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

test('a follow request updates the same account on both Discover tabs',async()=>{
  const rendered=fixture(false);
  assert.equal(rendered.followButton(rendered.meal).props.children,'actions.request');
  rendered.followButton(rendered.person).props.onClick();
  await new Promise(setImmediate);
  assert.deepEqual(rendered.requests,[{action:'request',handle:'fixture'}]);
  assert.equal(rendered.followButton(rendered.meal).props.children,'requested');
  assert.equal(rendered.followButton(rendered.person).props.children,'requested');
});
