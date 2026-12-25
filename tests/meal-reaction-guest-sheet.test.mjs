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
function fixture(locale,onJoin,{signedIn=false,likes=2,owner=false,commentsHref,media,fetch=()=>assert.fail('Guest engagement must never send a write'),person=()=>'a',fetchAs=(_person,...request)=>fetch(...request)}={}){
  const exports={},states=[];
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')).discover;
  let index=0;
  const jsx=(type,props)=>({type,props});
  const deps={
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    react:{
      createContext:()=>({Provider:'like-provider'}),
      useCallback:fn=>fn,
      useSyncExternalStore:(_subscribe,getSnapshot)=>getSnapshot(),
      useEffect(run,deps){const i=index++;if(!(i in states)||!deps||deps.some((value,at)=>value!==states[i][at])){states[i]=deps??[];run();}},
      useRef(current){const i=index++;return states[i]??={current};},
      useState(initial){
        const i=index++;
        if(!(i in states))states[i]=initial;
        return [states[i],update=>{states[i]=typeof update==='function'?update(states[i]):update;}];
      },
    },
    'next/link':{default:'link'},
    'next-intl':{useTranslations:()=>((key,{count}={})=>key==='commentCount'?`comments:${count}`:key==='likeCount'?`likes:${count}`:messages[key])},
    '@/components/UndoToast':{default:'toast'},
    '@/components/ui/ActionButton':{ActionButton:'button'},
    '@/components/ui/Icon':{Icon:'icon'},
    '@/components/ui/Sheet':{Sheet:'sheet'},
    '@/lib/cancellation':{abortSignals:{timeout:()=>undefined}},
    '@/lib/auth/shared-return':{withSharedReturn},
    '@/lib/auth/fetch-as':{fetchAs},
    '@/lib/auth/stored-session-owner':{storedSessionOwner:person},
    '@/lib/social/comment-count':{commentCountDelta:()=>0,resetCommentCountDelta:()=>{},subscribeCommentCount:()=>()=>{}},
  };
  vm.runInNewContext(source,{exports,fetch,
    require(name){assert.ok(name in deps,name);return deps[name];}});
  return ()=>{
    index=0;
    return nodes(exports.default({postId,signedIn,likes,comments:3,onJoin,owner,commentsHref,media}));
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

test('like updates immediately, suppresses repeat taps, and restores the original count on failure',async()=>{
  const requests=[];
  let finish;
  const render=fixture('en',undefined,{signedIn:true,fetch:async(url,options)=>{
    requests.push([url,options.method]);
    return await new Promise(resolve=>{finish=resolve;});
  }});
  const heart=()=>render().find(node=>node.props['aria-pressed']!==undefined);
  assert.equal(heart().props['aria-pressed'],false);
  heart().props.onClick();
  assert.equal(heart().props['aria-pressed'],true);
  assert.equal(heart().props.children[1].props.children,3);
  assert.equal(heart().props.pending,true);
  heart().props.onClick();
  assert.deepEqual(requests,[['/api/social/'+postId+'/like','PUT']]);
  finish({ok:false});
  await new Promise(setImmediate);
  assert.equal(heart().props['aria-pressed'],false);
  assert.equal(heart().props.children[1].props.children,2);
  assert.equal(heart().props.pending,false);
  assert.ok(render().some(node=>node.props.role==='alert'&&node.props.text.includes('Try again.')));
});

test('a failed unlike restores the filled heart without replaying the pop',async()=>{
  let succeed = true;
  const render=fixture('en',undefined,{signedIn:true,fetch:async()=>({
    ok:succeed,
    json:async()=>({liked:true}),
  })});
  const heart=()=>render().find(node=>node.props['aria-pressed']!==undefined);
  heart().props.onClick();
  await new Promise(setImmediate);
  assert.match(heart().props.children[0].props.className,/meal-like-pop/);
  succeed=false;
  heart().props.onClick();
  await new Promise(setImmediate);
  assert.equal(heart().props['aria-pressed'],true);
  assert.doesNotMatch(heart().props.children[0].props.className,/meal-like-pop/);
});


test('the Like count reserves room for both sides of a digit boundary', async()=>{
  const render=fixture('en',undefined,{signedIn:true,likes:9,fetch:async()=>({ok:true,json:async()=>({liked:true})})});
  const heart=()=>render().find(node=>node.props['aria-pressed']!==undefined);
  assert.equal(heart().props.children[1].props.style.width,'2ch');
  heart().props.onClick();
  assert.equal(heart().props.children[1].props.children,10);
  assert.equal(heart().props.children[1].props.style.width,'2ch');
  await new Promise(setImmediate);
  assert.equal(heart().props.children[1].props.style.width,'2ch');
});

test('a photo gesture adds a like once, and a later heart tap still unlikes',async()=>{
  const writes=[];
  const render=fixture('en',undefined,{
    signedIn:true,
    media:{type:'photo',props:{}},
    fetch:async(_url,{method})=>{writes.push(method);return {ok:true,json:async()=>({liked:method==='PUT'})};},
  });
  const photoLike=()=>render().find(node=>node.type==='like-provider').props.value;
  for(let i=0;i<2;i++){
    photoLike()();
    await new Promise(setImmediate);
  }
  assert.deepEqual(writes,['PUT']);
  const heart=render().find(node=>node.props['aria-pressed']!==undefined);
  assert.equal(heart.props['aria-pressed'],true);
  heart.props.onClick();
  await new Promise(setImmediate);
  assert.deepEqual(writes,['PUT','DELETE']);
});

test('an owner sees both counts and only comments has an action',()=>{
  const path='/posts/'+postId+'#meal-comments';
  const tree=fixture('en',undefined,{signedIn:true,owner:true,commentsHref:path})();
  assert.ok(tree.some(node=>node.props.children==='likes:2'));
  assert.equal(tree.filter(node=>node.type==='button').length,0);
  const comment=tree.find(node=>node.props['aria-label']==='comments:3');
  assert.equal(comment.props.href,path);
});

// #2002: a page left open belongs to the person it was drawn for.
test('a like on a page drawn for someone else names them, is refused once, and the next tap is the new person\'s',async()=>{
  let signedIn='A';const sent=[];
  const render=fixture('en',undefined,{signedIn:true,person:()=>signedIn,fetchAs:async who=>{sent.push(who);return who===signedIn?{ok:true,status:200,json:async()=>({liked:true})}:{ok:false,status:403};}});
  const heart=()=>render().find(node=>node.props['aria-pressed']!==undefined);
  heart();signedIn='B';
  heart().props.onClick();await new Promise(setImmediate);
  assert.deepEqual(sent,['A']);assert.equal(heart().props['aria-pressed'],false);assert.ok(render().some(node=>node.props.role==='alert'));
  heart().props.onClick();await new Promise(setImmediate);
  assert.deepEqual(sent,['A','B']);assert.equal(heart().props['aria-pressed'],true);
});
