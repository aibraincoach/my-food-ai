import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import {createTranslator} from 'next-intl';
import * as followNames from '../src/lib/social/follow-name.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source=ts.transpileModule(readFileSync(new URL('../src/components/social/Discover.tsx',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

const followSource=ts.transpileModule(readFileSync(new URL('../src/components/social/use-discover-follow.ts',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;

function nodes(node){
  if(Array.isArray(node))return node.flatMap(nodes);
  return node?.props?[node,...nodes(node.props.children)]:[];
}
function fixture(example,{rejectFollow=false,locale,handles=['fixture'],state='none',signedIn=true}={}){
  const meals=handles.map((handle,index)=>({id:'fixture-meal-'+index,example,handle,items:[],photos:[{url:'/p/fixture.webp'}],follow_state:state}));
  const people=handles.map(handle=>({handle,meal_count:1,photos:[],follow_state:state}));
  const [meal]=meals,[person]=people;
  const messages=locale&&JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
  const useTranslations=namespace=>messages?createTranslator({locale,namespace,messages}):(key=>key);
  const exports={},rootState=[],requests=[];
  let activeState,index,pages=0;
  const jsx=(type,props)=>({type,props});
  const deps={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    '@/components/UndoToast':{default:'toast'},
    '@/components/ui/ActionButton':{ActionButton:'button'},
    'react':{
      useRef(initial){
        const slot=index++;
        return activeState[slot]??={current:initial};
      },
      useState(initial){
        const slots=activeState,slot=index++;
        if(!(slot in slots)){
          slots[slot]=initial&&typeof initial==='object'&&'items' in initial
            ?{...initial,items:pages++===0?meals:people,loaded:true}
            :typeof initial==='function'?initial():initial;
        }
        return [slots[slot],update=>{slots[slot]=typeof update==='function'?update(slots[slot]):update;}];
      },
      useCallback:fn=>fn,
      useEffect:()=>{},
    },
    'next/link':{default:'link'},
    'next-intl':{useLocale:()=>locale??'en',useTranslations},
    '@/components/LocalTime':{LocalTime:'time'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/lib/ui/use-desktop':{useDesktop:()=>true},
    '@/lib/auth/shared-return':{withSharedReturn:path=>path},
    '@/lib/cancellation':{abortSignals:{timeout:()=>undefined}},
    '@/lib/nutrition/totals':{sumNutrition:()=>null,formatTotalEnergy:()=>420},
    '@/lib/social/follow-name':followNames,
    '@/lib/auth/fetch-as':{fetchAs:(_person,...request)=>fetch(...request)},'@/lib/auth/use-drawn-for':{useDrawnFor:()=>({current:'viewer'})},
    '@/lib/social/follow-onboarding':{followResult:value=>value},
    './MealReactions':{default:'meal-reactions'},
  };
  const fetch=async(url,{body})=>{
    assert.equal(url,'/api/social/follow');
    requests.push(JSON.parse(body));
    return {ok:!rejectFollow,json:async()=>({result:'pending'})};
  };
  const follow={};
  vm.runInNewContext(followSource,{exports:follow,fetch,require:name=>deps[name]});
  deps['./use-discover-follow']=follow;
  vm.runInNewContext(source,{exports,fetch,require(name){
    if(name in deps)return deps[name];
    if(sharedNumbersModules[name])return sharedNumbersModules[name];
    if(name.startsWith('@/components/'))return {default:name};
    throw Error('Unexpected Discover dependency '+name);
  }});
  function render(component,props,slots=[]){
    activeState=slots;
    index=0;
    return nodes(component(props));
  }
  function row(item){
    const root=render(exports.default,{initialTab:'meals',signedIn},rootState);
    const card=root.find(node=>node.props.meal===item||node.props.person===item||
      node.props.meal?.id===meal.id&&item===meal||node.props.person?.handle===person.handle&&item===person);
    return render(card.type,card.props);
  }
  function followButton(item){
    const control=row(item).find(node=>node.props.handle===item.handle&&typeof node.props.signedIn==='boolean');
    return render(control.type,control.props).find(node=>node.type==='button');
  }
  return {meal,person,meals,people,requests,row,followButton,root:()=>render(exports.default,{initialTab:'meals',signedIn},rootState)};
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
  const sameAccountOnMeals = rendered.followButton(rendered.meal);
  rendered.followButton(rendered.person).props.onClick();
  assert.equal(rendered.followButton(rendered.person).props.pending,true);
  assert.equal(rendered.followButton(rendered.meal).props.pending,true);
  sameAccountOnMeals.props.onClick();
  await new Promise(setImmediate);
  assert.deepEqual(rendered.requests,[{action:'request',handle:'fixture'}]);
  assert.equal(rendered.followButton(rendered.meal).props.doneLabel,'requested');
  assert.equal(rendered.followButton(rendered.person).props.doneLabel,'requested');
});

test('a failed follow returns both tabs to rest and reports the failure', async()=>{
  const fixtureState=fixture(false,{rejectFollow:true});
  const {meal,person,requests,followButton,row}=fixtureState;
  followButton(meal).props.onClick();
  await new Promise(setImmediate);
  assert.equal(requests.length,1);
  assert.equal(fixtureState.root().filter(node=>node.type==='toast'&&node.props.role==='alert'&&node.props.text==='followFailed').length,1);
  for(const item of [meal,person]){
    const button=followButton(item);
    assert.equal(button.props.pending,false);
    assert.equal(button.props.done,false);
    assert.equal(button.props.children,'actions.request');
    const control=row(item).find(node=>node.props.handle===meal.handle&&typeof node.props.signedIn==='boolean');
    assert.equal(control.props.followRequest,'failed');
  }
});

for(const locale of ['en','ja']) for(const [state,signedIn] of [['none',true],['pending',true],['accepted',true],['none',false]]){
 test('Discover names distinct follow controls in '+locale+' ('+(signedIn?state:'guest')+')',()=>{
  const view=fixture(false,{locale,handles:['sora.eats','nina_m','kenji'],state,signedIn});
  for(const rows of [view.meals,view.people]){
   const controls=rows.map(item=>view.followButton(item));
   const names=controls.map(button=>button.props['aria-label']);
   assert.equal(new Set(names).size,rows.length);
   for(const [index,button] of controls.entries()){
    assert.ok(names[index].includes('@'+rows[index].handle));
    assert.ok(names[index].includes(button.props.done?button.props.doneLabel:button.props.children));
   }
  }
 });
}
