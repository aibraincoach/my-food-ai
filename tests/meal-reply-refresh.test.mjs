import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compile=file=>ts.transpileModule(readFileSync(new URL('../'+file,import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
const repliesCode=compile('src/components/social/MealReplies.tsx');
const reactionsCode=compile('src/components/social/MealReactions.tsx');
const storeCode=compile('src/lib/social/comment-count.ts');
const settle=()=>new Promise(setImmediate);
function nodes(node){
  if(Array.isArray(node))return node.flatMap(nodes);
  return node?.props?[node,...nodes(node.props.children)]:[];
}
function fixture({failWrites=false,failDelete=false,comments=2}={}){
  let index=0,mount=true,refreshes=0,dirty=false;
  const values=[],effects=[],mutations=[],unsubs=[];
  const jsx=(type,props)=>({type,props});
  const store={};
  vm.runInNewContext(storeCode,{exports:store,Map,Set});
  const react={
    useState(initial){
      const i=index++;
      if(!(i in values))values[i]=initial;
      return [values[i],update=>{const next=typeof update==='function'?update(values[i]):update;if(!Object.is(next,values[i])){values[i]=next;dirty=true;}}];
    },
    useRef(current){
      const i=index++;
      return values[i]??={current};
    },
    useEffect(fn){if(mount)effects.push(fn);},
    useCallback:fn=>fn,
    useSyncExternalStore(subscribe,getSnapshot){
      const i=index++;
      if(!(i in unsubs))unsubs[i]=subscribe(()=>{dirty=true;});
      return getSnapshot();
    },
    createContext:()=>({Provider:'like-provider'}),
  };
  const signedIn={id:'a'},sent=[];
  const deps={
    react,
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    'next/link':{default:'link'},
    'next/navigation':{useRouter:()=>({refresh(){refreshes++;}})},
    'next-intl':{useLocale:()=>'en',useTranslations:()=>((key,{count}={})=>key==='commentCount'?'comments:'+count:key)},
    '@/lib/auth/shared-return':{withSharedReturn:path=>path},
    '@/lib/cancellation':{abortSignals:{scope:()=>({dispose(){}}),timeout:()=>undefined}},
    '@/lib/social/comment-count':store,
    '@/lib/auth/stored-session-owner':{storedSessionOwner:()=>signedIn.id},
    '@/lib/auth/fetch-as':{fetchAs:(person,path,init)=>{sent.push(person);return fetch(path,init);}},
    '@/components/PostHandle':{useProfileIdentity:()=>({handle:'test-owner'})},
    '@/components/UndoToast':{default:'toast'},
    '@/components/ui/ActionButton':{ActionButton:'button'},
    '@/components/Avatar':{default:'avatar'},
    '@/components/LocalTime':{LocalTime:'time'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/i18n/format':{formatNumber:(_locale,value)=>String(value)},
  };
  const require=name=>{assert.ok(name in deps,name);return deps[name];};
  const fetch=async(path,{method='GET'}={})=>{
    if(method==='GET')return {ok:true,json:async()=>({replies:[],next:null})};
    mutations.push({method,path});
    return {ok:failDelete&&method==='DELETE'?false:!failWrites,json:async()=>({id:'reply-id'})};
  };
  const replies={},reactions={};
  vm.runInNewContext(repliesCode,{exports:replies,fetch,require,Date,AbortController});
  vm.runInNewContext(reactionsCode,{exports:reactions,fetch,require});
  function render(){
    let passes=0,replyTree,reactionTree;
    do{
      dirty=false;index=0;
      replyTree=replies.default({postId:'meal-id',signedIn:true});
      reactionTree=reactions.default({postId:'meal-id',signedIn:true,likes:0,comments});
    }while(dirty&&++passes<10);
    mount=false;
    return nodes([replyTree,reactionTree]);
  }
  return {render,effects,mutations,signedIn,sent,refreshes:()=>refreshes};
}
function countLabel(tree){return tree.find(node=>node.props['aria-label']?.startsWith('comments:'))?.props['aria-label'];}
async function send(f){
  f.render();
  for(const effect of f.effects)effect();
  await settle();
  f.render().find(node=>node.type==='textarea').props.onChange({target:{value:'Fresh comment'}});
  f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  await settle();
}
test('successful replies update the visible meal count after send and delete without a refresh',async()=>{
  const f=fixture();
  assert.equal(countLabel(f.render()),'comments:2');
  await send(f);
  const reply=f.render().find(node=>node.props.reply?.id==='reply-id');
  assert.ok(reply);
  assert.equal(f.refreshes(),0);
  assert.equal(countLabel(f.render()),'comments:3');
  reply.props.onDelete();
  f.render().find(node=>node.type==='button'&&node.props.children==='deleteComment').props.onClick();
  await settle();
  assert.equal(f.refreshes(),0);
  assert.equal(countLabel(f.render()),'comments:2');
  assert.ok(!f.render().some(node=>node.props.reply?.id==='reply-id'));
  assert.deepEqual(f.mutations,[
    {method:'POST',path:'/api/social/meal-id/replies'},
    {method:'DELETE',path:'/api/social/meal-id/replies/reply-id'},
  ]);
});
test('a failed send preserves the draft and does not change the meal count',async()=>{
  const f=fixture({failWrites:true});
  await send(f);
  const tree=f.render();
  assert.equal(f.refreshes(),0);
  assert.equal(countLabel(tree),'comments:2');
  assert.equal(tree.find(node=>node.type==='textarea').props.value,'Fresh comment');
  assert.ok(tree.some(node=>node.props.children==='commentFailed'));
});
test('a failed delete keeps the reply and the count unchanged',async()=>{
  const f=fixture({failDelete:true});
  await send(f);
  const reply=f.render().find(node=>node.props.reply?.id==='reply-id');
  assert.ok(reply);
  assert.equal(countLabel(f.render()),'comments:3');
  reply.props.onDelete();
  f.render().find(node=>node.type==='button'&&node.props.children==='deleteComment').props.onClick();
  await settle();
  const tree=f.render();
  assert.equal(f.refreshes(),0);
  assert.equal(countLabel(tree),'comments:3');
  assert.ok(tree.some(node=>node.props.reply?.id==='reply-id'));
  assert.ok(tree.some(node=>node.props.children==='deleteFailed'));
});
test('comment-count store clears its delta when the last subscriber unmounts',async()=>{
  const store={};
  vm.runInNewContext(storeCode,{exports:store,Map,Set});
  let changes=0;
  const unsubscribe=store.subscribeCommentCount('meal-id',()=>{changes++;});
  store.adjustCommentCount('meal-id',1);
  assert.equal(store.commentCountDelta('meal-id'),1);
  assert.equal(changes,1);
  unsubscribe();
  assert.equal(store.commentCountDelta('meal-id'),0);
  store.adjustCommentCount('meal-id',1);
  assert.equal(store.commentCountDelta('meal-id'),0);
});

test('a comment names the person who began it, also when someone else signs in before it is sent',async()=>{
  const f=fixture({failWrites:true});
  f.render();for(const effect of f.effects)effect();await settle();
  const type=value=>f.render().find(node=>node.type==='textarea').props.onChange({target:{value}});
  const submit=async()=>{f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();};
  type('Words');f.signedIn.id='b';type('Words of A');await submit();
  assert.deepEqual(f.sent,['a']);
  assert.equal(f.render().find(node=>node.type==='textarea').props.value,'Words of A');
  type('');type('Words of B');await submit();
  assert.deepEqual(f.sent,['a','b']);
});
