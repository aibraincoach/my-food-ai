import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {withSharedReturn} from '../src/lib/auth/shared-return.ts';

const postId='7f650000-0000-4000-8000-000000000001';
const source=ts.transpileModule(readFileSync(new URL('../src/components/social/MealReactions.tsx',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
function nodes(node){
  if(Array.isArray(node))return node.flatMap(nodes);
  return node?.props?[node,...nodes(node.props.children)]:[];
}
function fixture(locale,onJoin){
  const exports={},states=[];
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')).discover;
  let index=0;
  const jsx=(type,props)=>({type,props});
  const deps={
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    react:{
      useRef:current=>({current}),
      useState(initial){
        const i=index++;
        if(!(i in states))states[i]=initial;
        return [states[i],update=>{states[i]=typeof update==='function'?update(states[i]):update;}];
      },
    },
    'next/link':{default:'link'},
    'next-intl':{useTranslations:()=>((key,{count}={})=>key==='commentCount'?`comments:${count}`:messages[key])},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/lib/cancellation':{},
    '@/lib/auth/shared-return':{withSharedReturn},
  };
  vm.runInNewContext(source,{exports,fetch:()=>assert.fail('Guest engagement must never send a write'),
    require(name){assert.ok(name in deps,name);return deps[name];}});
  return ()=>{
    index=0;
    return nodes(exports.default({postId,signedIn:false,likes:2,comments:3,onJoin}));
  };
}

for(const [locale,title,body,create,signin] of [
  ['en','Join to like and comment','Make a free account to like meals and write comments.','Create account','Sign in'],
  ['ja','登録していいね・コメントする','無料のアカウントを作ると、食事にいいねしたりコメントを書いたりできます。','アカウント作成','サインイン'],
])test(locale+' guest heart and count open one join sheet and keep the meal return',()=>{
  const render=fixture(locale);
  const tree=render();
  const buttons=tree.filter(node=>node.type==='button');
  assert.equal(buttons.length,2);
  assert.deepEqual(buttons.map(node=>nodes(node).find(child=>child.type==='span').props.children),[2,3]);
  for(const button of buttons){
    button.props.onClick();
    const sheet=render().find(node=>node.type==='sheet');
    assert.equal(sheet.props.open,true);
    assert.equal(sheet.props.label,title);
    assert.ok(nodes(sheet).some(node=>node.props.children===body));
    const links=nodes(sheet).filter(node=>node.type==='link');
    assert.deepEqual(links.map(link=>[link.props.children,link.props.href]),[
      [create,withSharedReturn('/sign-up','/social/'+postId)],
      [signin,withSharedReturn('/sign-in','/social/'+postId)],
    ]);
    sheet.props.onClose();
    assert.equal(render().find(node=>node.type==='sheet').props.open,false);
  }
});

test('both Discover guest controls use the same supplied join action',()=>{
  let opens=0;
  const render=fixture('en',()=>{opens++;});
  const buttons=render().filter(node=>node.type==='button');
  assert.equal(buttons.length,2);
  for(const button of buttons)button.props.onClick();
  assert.equal(opens,2);
  assert.ok(!render().some(node=>node.type==='sheet'));
});
