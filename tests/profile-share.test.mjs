import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=fs.readFileSync(new URL('../src/components/MealShare.tsx',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const settle=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};

function fixture({locale='en',native=true,failShare=false,clipboardFails=false}={}){
  const messages=JSON.parse(fs.readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8')).post.share;
  const t=(key,values={})=>{let value=messages[key]??key;for(const [k,v]of Object.entries(values))value=value.replaceAll('{'+k+'}',String(v));return value;};
  const states=[],effects=[],calls={prepare:[],native:[],clipboard:[]};
  let index=0,dirty=false,tree=null;
  const jsx=(type,props)=>typeof type==='function'?type(props??{}):{type,props:props??{}};
  const hooks={
    useState(initial){const i=index++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],next=>{const v=typeof next==='function'?next(states[i]):next;if(!Object.is(v,states[i])){states[i]=v;dirty=true;}}];},
    useRef(initial){const i=index++;return states[i]??={current:initial};},
    useEffect(fn,deps){const i=index++;const prev=effects[i];if(!prev||!deps||deps.some((v,j)=>v!==prev.deps[j])){prev?.cleanup?.();effects[i]={deps,cleanup:fn()};}},
    useSyncExternalStore(_subscribe,snapshot){index++;return snapshot();},
  };
  const attribution={
    createAttributionSequence:()=>({
      prepare:async(base,target)=>{calls.prepare.push({base,target});return base+'?s='+'A'.repeat(22);},
      clear(){},latestUrl:base=>base,
    }),
  };
  const share={
    canShareMeal:()=>native,
    mealShareUrl:code=>'https://noexcusesfoodapp.tech/m/'+code,
    nativeMealShare:async(url,title)=>{calls.native.push({url,title});if(failShare)throw Error('share failed');return 'shared';},
  };
  const navigator={clipboard:{writeText:async text=>{if(clipboardFails)throw Error('copy failed');calls.clipboard.push(text);}}};
  const deps={
    'react':hooks,
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
    'next-intl':{useTranslations:()=>t},
    '@/components/ui/Icon':{Icon:'span'},
    '@/components/ui/ActionButton':{ActionButton:props=>jsx('button',{...props,children:props.done?props.doneLabel:props.pending?props.busyLabel:props.children})},
    '@/components/ui/profileAction':{profileActionClass:'profile-action'},
    '@/lib/cancellation':{abortSignals:{scope:()=>({signal:{aborted:false},abort(){},dispose(){}})}},
    '@/lib/sharing/attribution-client':attribution,
    '@/lib/brand':{publicAppUrl:path=>'https://noexcusesfoodapp.tech'+path},
    '@/lib/sharing/share':share,
  };
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in deps,name);return deps[name];},navigator,setTimeout:()=>1,clearTimeout(){},Promise});
  let current=null;
  const render=props=>{if(props)current=props;let passes=0;do{dirty=false;index=0;tree=exports.ProfileShare(current);}while(dirty&&++passes<10);return tree;};
  const nodes=value=>{if(Array.isArray(value))return value.flatMap(nodes);return value&&typeof value==='object'&&value.props?[value,...nodes(value.props.children)]:[];};
  const text=value=>Array.isArray(value)?value.map(text).join(''):typeof value==='object'&&value?text(value.props?.children):typeof value==='string'||typeof value==='number'?String(value):'';
  const button=()=>nodes(tree).find(n=>n.type==='button');
  const click=async()=>{button().props.onClick();render(current);await settle();render(current);};
  return {render,click,button,text:node=>text(node??tree),nodes:()=>nodes(tree),calls,t};
}

for(const locale of ['en','ja']){
  test(`${locale}: signed-in profile share prepares a profile token and shares title plus profile link`,async()=>{
    const f=fixture({locale});
    f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    await settle();f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    assert.equal(f.text(f.button()),locale==='en'?'Share profile':'プロフィールを共有');
    assert.deepEqual(JSON.parse(JSON.stringify(f.calls.prepare[0].target)),{kind:'profile',handle:'ayu_t',private:false});
    assert.equal(f.calls.prepare[0].base,'https://noexcusesfoodapp.tech/people/ayu_t');
    await f.click();
    assert.equal(f.calls.native.length,1);
    assert.equal(f.calls.native[0].title,'Ayu T @ayu_t');
    assert.equal(f.calls.native[0].url,'https://noexcusesfoodapp.tech/people/ayu_t?s='+'A'.repeat(22));
    assert.equal(f.nodes().some(n=>n.props?.role==='alert'),false);
  });
  test(`${locale}: signed-out profile share sends the base link with no attribution request`,async()=>{
    const f=fixture({locale});
    f.render({handle:'ayu_t',name:'   ',signedIn:false});
    await settle();f.render({handle:'ayu_t',name:'   ',signedIn:false});
    assert.equal(f.calls.prepare.length,0);
    await f.click();
    assert.equal(f.calls.native.length,1);
    assert.equal(f.calls.native[0].title,'@ayu_t');
    assert.equal(f.calls.native[0].url,'https://noexcusesfoodapp.tech/people/ayu_t');
  });
  test(`${locale}: desktop without a share sheet copies the profile link and shows Link copied`,async()=>{
    const f=fixture({locale,native:false});
    f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    await settle();f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    assert.equal(f.text(f.button()),locale==='en'?'Copy link':'リンクをコピー');
    await f.click();
    assert.equal(f.calls.clipboard.length,1);
    assert.equal(f.calls.clipboard[0],'https://noexcusesfoodapp.tech/people/ayu_t?s='+'A'.repeat(22));
    assert.equal(f.text(f.button()),locale==='en'?'Link copied':'リンクをコピーしました');
    assert.equal(f.nodes().some(n=>n.props?.role==='alert'),false);
  });
  test(`${locale}: a failed share writes the line and leaves Copy link usable`,async()=>{
    const f=fixture({locale,failShare:true});
    f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    await settle();f.render({handle:'ayu_t',name:'Ayu T',signedIn:true});
    await f.click();
    const alert=f.nodes().find(n=>n.props?.role==='alert');
    assert.ok(alert,'failure alert shown');
    assert.equal(f.text(alert),locale==='en'?'Sharing could not be opened. Copy the link instead.':'共有を開けませんでした。リンクをコピーしてください。');
    assert.equal(f.text(f.button()),locale==='en'?'Copy link':'リンクをコピー');
    await f.click();
    assert.equal(f.calls.clipboard.length,1);
  });
}
