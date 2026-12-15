import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const code=ts.transpileModule(readFileSync(new URL('../src/components/social/MealReplies.tsx',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
const settle=()=>new Promise(setImmediate);
function nodes(node){
  if(Array.isArray(node))return node.flatMap(nodes);
  return node?.props?[node,...nodes(node.props.children)]:[];
}
function fixture(failWrites=false){
  let index=0,mount=true,refreshes=0;
  const values=[],effects=[],exports={},mutations=[];
  const jsx=(type,props)=>({type,props});
  const deps={
    react:{
      useState(initial){
        const i=index++;
        if(!(i in values))values[i]=initial;
        return [values[i],update=>{values[i]=typeof update==='function'?update(values[i]):update;}];
      },
      useRef(current){
        const i=index++;
        return values[i]??={current};
      },
      useEffect(fn){if(mount)effects.push(fn);},
      useCallback:fn=>fn,
    },
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    'next/link':{default:'link'},
    'next/navigation':{useRouter:()=>({refresh(){refreshes++;}})},
    'next-intl':{useTranslations:()=>key=>key},
    '@/lib/auth/shared-return':{withSharedReturn:path=>path},
    '@/lib/cancellation':{abortSignals:{scope:()=>({dispose(){}}),timeout:()=>undefined}},
    '@/components/PostHandle':{useProfileIdentity:()=>({handle:'test-owner'})},
    '@/components/Avatar':{default:'avatar'},
    '@/components/LocalTime':{LocalTime:'time'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
  };
  vm.runInNewContext(code,{exports,Date,AbortController,fetch:async(path,{method='GET'}={})=>{
    if(method==='GET')return {ok:true,json:async()=>({replies:[],next:null})};
    mutations.push({method,path});
    return {ok:!failWrites,json:async()=>({id:'reply-id'})};
  },require(name){assert.ok(name in deps,name);return deps[name];}});
  function render(){
    index=0;
    const result=nodes(exports.default({postId:'meal-id',signedIn:true}));
    mount=false;
    return result;
  }
  return {render,effects,mutations,refreshes:()=>refreshes};
}
async function send(f){
  f.render();
  for(const effect of f.effects)effect();
  await settle();
  f.render().find(node=>node.type==='textarea').props.onChange({target:{value:'Fresh comment'}});
  f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  await settle();
}
test('successful replies refresh the visible meal count after send and delete',async()=>{
  const f=fixture();
  await send(f);
  const reply=f.render().find(node=>node.props.reply?.id==='reply-id');
  assert.ok(reply);
  assert.equal(f.refreshes(),1);
  reply.props.onDelete();
  f.render().find(node=>node.type==='button'&&node.props.children==='deleteComment').props.onClick();
  await settle();
  assert.equal(f.refreshes(),2);
  assert.ok(!f.render().some(node=>node.props.reply?.id==='reply-id'));
  assert.deepEqual(f.mutations,[
    {method:'POST',path:'/api/social/meal-id/replies'},
    {method:'DELETE',path:'/api/social/meal-id/replies/reply-id'},
  ]);
});
test('a failed send preserves the draft and does not refresh the meal count',async()=>{
  const f=fixture(true);
  await send(f);
  const tree=f.render();
  assert.equal(f.refreshes(),0);
  assert.equal(tree.find(node=>node.type==='textarea').props.value,'Fresh comment');
  assert.ok(tree.some(node=>node.props.children==='commentFailed'));
});
