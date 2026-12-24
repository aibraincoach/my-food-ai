import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const path=new URL('../src/components/PostDetail.tsx',import.meta.url);
const source=ts.transpileModule(readFileSync(path,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

function descendants(node){
  if(Array.isArray(node))return node.flatMap(descendants);
  if(!node||typeof node!=='object')return [];
  return [node,...descendants(node.props?.children)];
}

async function render({anonymous,verified=true}){
  const exports={},id=randomUUID(),userId=randomUUID();
  const user={id:userId,is_anonymous:anonymous};
  const jsx=(type,props)=>({type,props});
  let authReads=0;
  const deps={
    'react':{Suspense:'Suspense'},
    'react/jsx-runtime':{jsx,jsxs:jsx},
    'node:crypto':{randomUUID},
    'next/server':{connection:async()=>{}},
    'next-intl/server':{getTranslations:async()=>key=>key},
    'next/headers':{cookies:async()=>new Map(),headers:async()=>new Headers()},
    'next/navigation':{notFound(){throw Error('unexpected not found');},redirect(){throw Error('unexpected redirect');}},
    '@/lib/cancellation':{abortSignals:{timeout:()=>undefined}},
    '@/lib/auth/verified-user':{verifiedUserId:async()=>verified?userId:null},
    '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>{authReads++;return {data:{user}};}},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})}),rpc:async()=>({data:[],error:null})})},
    '@/lib/posts/days':{validZone:()=> 'UTC'},
    '@/lib/posts/items':{
      isUuid:value=>value===id,
      getPostDetailCore:async()=>({post:{id,user_id:userId,status:'ready',servings:1,visibility:'everyone',analysis_initialized_at:'2026-01-01T00:00:00Z'},card:{like_count:2,comment_count:3},slides:[],items:[],photo:null,cardData:null,identification:null,group:null}),
      getPostDetailSecondary:async()=>null,
    },
    '@/lib/posts/detail-readiness':{detailReadinessSnapshot:()=>null},
    '@/lib/posts/timeline':{readPostComments:async()=>[]},
    '@/lib/venues/validation':{validVenueInput:()=>false,mealVenueFromRow:row=>({place_id:row?.place_id??null,name:null,category:null,address:null,distance_m:null,lat:null,lng:null,has_location:Boolean(row)})},
  };
  vm.runInNewContext(source,{exports,require(name){
    if(name in deps)return deps[name];
    if(name.startsWith('@/components/'))return {default:name};
    throw Error('Unexpected detail dependency '+name);
  }});
  const tree=descendants(await exports.default({id}));
  return {tree,authReads};
}

for(const verified of [true,false])test('ready post shows comments only to joined accounts, verified header='+verified,async()=>{
  for(const anonymous of [true,false]){
    const {tree,authReads}=await render({anonymous,verified});
    assert.equal(tree.some(node=>node.type==='@/components/social/MealReplies'),!anonymous);
    assert.equal(tree.some(node=>node.type==='@/components/social/MealStatistics'),!anonymous);
    assert.equal(tree.some(node=>node.type==='@/components/Thread'),true,'Owner keeps Corrections');
    const counts=descendants(tree.find(node=>node.type==='@/components/OutlineOverlay').props.engagement).find(node=>node.type==='@/components/social/MealReactions');
    if(anonymous)assert.equal(counts,undefined);
    else{
      assert.equal(counts.type,'@/components/social/MealReactions');
      assert.equal(counts.props.owner,true);
      assert.equal(counts.props.likes,2);
      assert.equal(counts.props.comments,3);
      assert.equal(counts.props.commentsHref,'#meal-comments');
    }
    assert.equal(authReads,1);
    if(anonymous)assert.equal(tree.some(node=>node.type==='@/components/places/MealVenueSection'),false,'anonymous owners must not see venue UI');
  }
});
