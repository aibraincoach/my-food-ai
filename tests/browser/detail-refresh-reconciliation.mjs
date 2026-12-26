// Real PostDetail sibling composition and OutlineOverlay, reconciled by the
// pinned React DOM. External readers and unrelated controls are local fixtures.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const repo=process.cwd(),out=process.env.MFA_BROWSER_OUT;
assert.ok(out&&process.env.PLAYWRIGHT_MODULE,'Set an owned output directory and installed Playwright module');
await fs.mkdir(out,{recursive:true});
const shared=`import React from 'react';export const empty=()=>null;`;
const modules={
 'node:crypto':`export const randomUUID=()=>String(++globalThis.__token);`,
 'next/server':`export const connection=async()=>{};`,
 'next/headers':`export const cookies=async()=>({get(){}});export const headers=async()=>({get(){return null}});`,
 'next/navigation':`export const useRouter=()=>({refresh(){},replace(){}});export const redirect=()=>{throw Error('unexpected redirect')};export const notFound=()=>{throw Error('unexpected not found')};`,
 'next-intl':`import {createTranslator} from 'use-intl/core';import messages from '${repo}/messages/en.json';export const useLocale=()=> 'en';export const useTranslations=namespace=>createTranslator({locale:'en',namespace,messages});`,
 'next-intl/server':`export const getTranslations=async()=>key=>key;`,
 '@/lib/cancellation':`export const abortSignals={timeout:()=>undefined};`,
 '@/lib/auth/verified-user':`export const verifiedUserId=async()=> 'owner';`,
 '@/lib/supabase/server':`export const createClient=async()=>({auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}}})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})}),rpc:async()=>({data:null})});`,
 '@/lib/posts/days':`export const validZone=()=> 'UTC';`,
 '@/lib/posts/timeline':`export const readPostComments=async()=>[];`,
 '@/lib/posts/detail-readiness':`export const detailReadinessSnapshot=row=>row;`,
 '@/lib/posts/items':`export const isUuid=()=>true;export const getPostDetailCore=async()=>globalThis.__detail;export const getPostDetailSecondary=async()=>({});`,
 '@/components/DetailRefreshOwner':shared+`export default function Owner({children}){return children}`,
 '@/components/DetailSecondary':shared+`export const useDetailSecondary=()=>null;export function DetailSecondaryProvider({children}){return children}export const DetailSecondaryValue=empty,DetailSecondaryStatus=empty,DetailAttribution=empty;`,
 '@/components/LocalTime':shared+`export const useDeviceTimeZone=()=> 'UTC';export const LocalTime=empty;export default empty;`,
 '@/components/PostDetailHeader':shared+`export default ()=>React.createElement('header',{'data-test-header':true});`,
 '@/components/Thread':shared+`export default ()=>React.createElement('section',{'data-test-thread':true});`,
 '@/components/social/MealVisibilityControl':shared+`export default ()=>React.createElement('aside',{'data-test-visibility':true});`,
 '@/components/PostHandle':`export const usePostHandle=()=> 'fixture';export const usePostAuthor=()=>({handle:'fixture',userId:'fixture',avatarMediaId:null});`,
 '@/components/useDrinkCard':`export const useDrinkCard=()=>null;`,
 '@/lib/nutrition/app-name':`export const displayItemName=item=>item.name;`,
 '@/lib/nutrition/resolution':`export const readResolution=()=>null;`,
 '@/lib/intake/drinks-from-items':`export const isDrinkItem=()=>false;`,
 '@/lib/nutrition/hot-pot':`export const sharedPotMarker=()=>false;`,
 '@/lib/media/retained-image':`export const imageIdentity=url=>url;`,
 '@/lib/posts/feed-photo-url':`export const feedPhotoSrcSet=()=>undefined;`,
 '@/lib/media/photo-box':`export const desktopPhotoVars=()=>({});export const photoBoxStyle=()=>({aspectRatio:'1'});`,
 '@/lib/intake/alcohol':`export const alcoholGrams=()=>0,isAlcoholic=()=>false,itemAlcoholUnknown=()=>false;`,
 '@/lib/nutrition/table':`export const nutritionTableRows=()=>[];`,
 '@/i18n/format':`export const formatDate=()=>'',formatNumber=(_l,n)=>String(n),formatPortion=(_l,n)=>n+' g';`,
 '@/lib/pipeline/card-data':`export const localizeCardData=x=>x,cardDataFromRow=x=>x;`,
 '@/components/ResultsCard':shared+`export const ARROW_GUTTER=0;export const ResultsCard=empty;`,
 '@/components/ItemRows':shared+`export const outlineColor=()=> 'red';export default empty;`,
 '@/components/ui/Shimmer':shared+`export const Shimmer=empty;`,
 '@/components/social/SharedNumbers':shared+`export const SharedNumbersBox=({children})=>children??null;export default empty;`,
 '@/lib/media/photo-retry':`export const usePhotoRetry=src=>({src,key:src,attempt:0,retrying:false,failed:false,onError(){},onLoad(){}});`,
 '@/lib/venues/validation':`export const mealVenueFromRow=()=>null;`,
 '@/components/MealWaiting':shared+`export default ()=>React.createElement('p',{'data-meal-waiting':true},'waiting');`,
 '@/components/OwnerMealNotices':shared+`export const MealFailed=empty,RefusedPhoto=empty;`,
 '@/components/PhotoRail':shared+`export function PhotoRail({children}){return children}export default PhotoRail;`,
 '@/components/PostActions':shared+`export default ()=>React.createElement('div',{'data-test-actions':true});`,
 '@/components/PostCaption':shared+`export default ({caption})=>React.createElement('p',{'data-test-caption':true},caption);`,
 '@/components/NutritionSummary':shared+`export default ({items})=>React.createElement('p',{'data-test-nutrition':true},items.reduce((n,i)=>n+i.calories,0)+' kcal');`,
};
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import PostDetail from '${repo}/src/components/PostDetail.tsx';
globalThis.__token=0;const root=createRoot(document.getElementById('root'));
const photo={id:'photo',url:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>',width:2,height:2};
window.transition=async(status,calories=null)=>{const initialized=calories!==null;globalThis.__detail={post:{id:'meal',user_id:'owner',status,analysis_initialized_at:initialized?'2026-12-12':null,caption:'Fixture meal',eaten_at:'2026-12-12T12:00:00Z',visibility:'only_me',servings:1},card:null,slides:[{...photo,kind:'photo'}],photo,items:initialized?[{id:'item',name:'Food',calories,portion_grams:100,portion_text:'100 g',box:null,maskUrl:null,source_ref:'1'}]:[],cardData:{},identification:null};const tree=await PostDetail({id:'meal'});flushSync(()=>root.render(tree));await new Promise(r=>setTimeout(r,20));return {photos:document.querySelectorAll('#root img').length,actions:document.querySelectorAll('[data-test-actions]').length,captions:document.querySelectorAll('[data-test-caption]').length,nutrition:document.querySelectorAll('[data-test-nutrition]').length,threads:document.querySelectorAll('[data-test-thread]').length,updating:document.body.innerText.includes('Updating nutrition'),text:document.body.innerText};};`;
const result=await build({stdin:{contents:entry,resolveDir:repo,loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'detail-fixtures',setup(b){b.onResolve({filter:/^(?:@\/|next\/|next-intl|node:crypto)/},args=>{
 if(args.path==='@/components/OutlineOverlay')return{path:repo+'/src/components/OutlineOverlay.tsx'};
 if(args.path==='@/lib/theme/tokens')return{path:repo+'/src/lib/theme/tokens.ts'};
 return{path:args.path,namespace:'fixture'};
 });b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:modules[args.path]??(args.path.startsWith('@/components/')?shared+'export default empty;':(()=>{throw Error('Missing fixture '+args.path)})()),loader:'js',resolveDir:repo}));}}]});
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
let browser;const receipt={states:[],pass:false};
try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox','--renderer-process-limit=1']});
 const page=await browser.newPage({viewport:{width:390,height:844}});receipt.errors=[];page.on('pageerror',e=>receipt.errors.push(e.message));
 await page.setContent('<div id="root"></div>');await page.addScriptTag({content:result.outputFiles[0].text});
 for(const [status,calories] of [['queued',null],['processing',null],['ready',314],['processing',314],['ready',157]]){
  const state=await page.evaluate(([status,calories])=>window.transition(status,calories),[status,calories]);receipt.states.push({status,calories,...state});
  assert.equal(state.photos,1,`${status}: exactly one photo`);assert.equal(state.actions,1,`${status}: exactly one actions block`);assert.equal(state.captions,1,`${status}: exactly one caption`);assert.equal(state.threads,1,`${status}: one thread`);
  assert.equal(state.nutrition,calories===null?0:1,`${status}: one current nutrition block`);
  if(status==='ready')assert.equal(state.updating,false,'no stale processing panel after ready');
 }
 assert.deepEqual(receipt.errors,[]);receipt.pass=true;console.log('PASS real PostDetail + OutlineOverlay queued/processing/ready/correction reconciliation');
}finally{await browser?.close();await fs.writeFile(path.join(out,'RESULT.json'),JSON.stringify(receipt,null,2));}
