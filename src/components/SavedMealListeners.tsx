'use client';
import {DisplayError,displayErrorText} from '@/i18n/display-error';
import type {ApiMessageCode} from '@/i18n/api-codes';
import {useFailureMessages} from '@/i18n/failure-messages';
import {useTranslations} from 'next-intl';
import {CaptureFailureError,captureFailureText,failureFromResponse} from '@/lib/posts/capture-failure';
import {uploadManager} from '@/lib/posts/upload-manager';
import {useCallback,useEffect,useRef,useState} from 'react';
import {usePathname,useRouter} from 'next/navigation';
import SavedMealsSheet from './SavedMealsSheet';
import LogAgainSheet,{type LogTarget} from './LogAgainSheet';
import {Sheet} from './ui/Sheet';
import {Field} from './ui/Field';
import {Button} from './ui/Button';
import type {FeedPost} from '@/lib/posts/feed';
import type {SavedMeal} from '@/lib/posts/saved';
import {registerSavedManager} from '@/lib/posts/saved-readiness';
async function request(missingCode:ApiMessageCode,url:string,method='GET',body?:unknown,signal?:AbortSignal){const r=await fetch(url,{signal,method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const result=await r.json();if(!r.ok)throw new CaptureFailureError(failureFromResponse(result,missingCode));return result;}
function savedLoadFailure(error:unknown,tf:ReturnType<typeof useFailureMessages>){return error instanceof CaptureFailureError ? captureFailureText(error.failure,tf)! : displayErrorText(error,tf(error instanceof TypeError?'the_connection_dropped':'route_f113aa0fb999'));}
export default function SavedMealListeners(){
 const tf=useFailureMessages();
 const tc=useTranslations('capture'),t=useTranslations('postMenu');
 const router=useRouter();const pathname=usePathname();const[meals,setMeals]=useState<SavedMeal[]>([]);const[open,setOpen]=useState(false);const[target,setTarget]=useState<LogTarget|null>(null);const[error,setError]=useState('');const[busyId,setBusyId]=useState<string|null>(null);const[toast,setToast]=useState<{id:string;name:string}|null>(null);const[rename,setRename]=useState<{id:string;name:string}|null>(null);const[value,setValue]=useState('');const lock=useRef(false);const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const saving=useRef(new Set<string>());const againVersion=useRef(0);
 const[search,setSearch]=useState(''),[next,setNext]=useState<string|null>(null),[loading,setLoading]=useState(false);
 const query=useRef(''),cursor=useRef<string|null>(null),pageRequest=useRef<AbortController|null>(null),pageVersion=useRef(0);
 const searchTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const refresh=useCallback(async(append=false)=>{
  if(searchTimer.current){clearTimeout(searchTimer.current);searchTimer.current=null;}
  if(query.current.length>80)throw new CaptureFailureError({code:'route_580d430e99ac'});
  if(append&&(!cursor.current||pageRequest.current))return;
  pageRequest.current?.abort();const controller=new AbortController(),version=++pageVersion.current;pageRequest.current=controller;setLoading(true);
  const params=new URLSearchParams({q:query.current});if(append&&cursor.current)params.set('cursor',cursor.current);
  try{const data=await request("route_f113aa0fb999",'/api/saved?'+params,'GET',undefined,controller.signal);
   if(controller.signal.aborted||version!==pageVersion.current)return;
   cursor.current=data.next;setNext(data.next);setError('');setMeals(previous=>append?[...previous,...data.meals.filter((meal:SavedMeal)=>!previous.some(prior=>prior.id===meal.id))]:data.meals);
  }catch(e){if(!controller.signal.aborted&&version===pageVersion.current)throw e;}finally{if(version===pageVersion.current){pageRequest.current=null;setLoading(false);}}
 },[]);
 useEffect(()=>()=>pageRequest.current?.abort(),[]);
 useEffect(()=>{if(open)return;pageVersion.current++;pageRequest.current?.abort();pageRequest.current=null;if(searchTimer.current){clearTimeout(searchTimer.current);searchTimer.current=null;}setLoading(false);},[open]);
 useEffect(()=>()=>{if(searchTimer.current)clearTimeout(searchTimer.current);},[]);
 const searchSaved=(value:string)=>{query.current=value;setSearch(value);setMeals([]);cursor.current=null;setNext(null);pageVersion.current++;pageRequest.current?.abort();pageRequest.current=null;setLoading(true);setError('');if(searchTimer.current){clearTimeout(searchTimer.current);searchTimer.current=null;}if(value.length>80){setLoading(false);setError(tf('route_580d430e99ac'));return;}searchTimer.current=setTimeout(()=>{searchTimer.current=null;void refresh().catch(e=>setError(savedLoadFailure(e,tf)));},200);};

 useEffect(()=>{const registration=registerSavedManager();const show=()=>{if(!registration.isCurrent())return;setOpen(true);setError('');void refresh().catch(e=>setError(e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : displayErrorText(e,t('mealLoadFailed'))));};const entry=(e:Event)=>{if((e as CustomEvent).detail?.entry==='saved')show();};
 const save=async(e:Event)=>{const d=(e as CustomEvent<{postId:string;savedMealId?:string|null;previousSaved?:boolean}>).detail;if(!d||typeof d.postId!=='string'||!d.postId||saving.current.has(d.postId))return;saving.current.add(d.postId);setError('');let previousId=d.savedMealId??null;try{
 if(previousId==='unknown'||(d.previousSaved===undefined&&d.savedMealId===undefined)){const found=await request("error_0795a0b4a0a6",'/api/saved?source_post_id='+encodeURIComponent(d.postId));previousId=found.savedMealId;}
 let savedMealId:string|null=null;
 if(previousId){await request("error_0795a0b4a0a6",`/api/saved/${previousId}`,'DELETE');}else{const result=await request("error_0795a0b4a0a6",'/api/saved','POST',{post_id:d.postId});savedMealId=result.id;setToast(result);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(null),3000);}
 // This emitter owns the SSR refresh for its id-only invalidation. Profile's
 // structural dirty state must receive a new seed; its subscriber must not
 // duplicate refreshes already owned by other mutation emitters.
 window.dispatchEvent(new CustomEvent('save-meal-result',{detail:{postId:d.postId,savedMealId}}));window.dispatchEvent(new CustomEvent('post-updated',{detail:{id:d.postId}}));router.refresh();void refresh().catch(()=>{});
 }catch(e){window.dispatchEvent(new CustomEvent('save-meal-result',{detail:{postId:d.postId,savedMealId:previousId,failed:true}}));setError(e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : e instanceof DisplayError?e.message:t('mealSaveFailed'));}finally{saving.current.delete(d.postId);}};
 const again=async(e:Event)=>{const d=(e as CustomEvent<{postId:string;post?:FeedPost}>).detail;if(!d||typeof d.postId!=='string'||!d.postId)return;const version=++againVersion.current;setError('');setTarget({id:d.postId,name:d.post?.caption||t('meal'),items:d.post?.items.map(item=>({name:item.name,portion_text:item.portion_text,portion_grams:item.portion_grams==null?null:Number(item.portion_grams),nutrition:{calories:item.calories==null?null:Number(item.calories),protein_g:item.protein_g==null?null:Number(item.protein_g),carbs_g:item.carbs_g==null?null:Number(item.carbs_g),fat_g:item.fat_g==null?null:Number(item.fat_g),micronutrients:item.micronutrients}})),thumbnail:d.post?.photoUrl,saved:false,loading:true});try{const start=new Date();start.setHours(0,0,0,0);const data=await request("error_0795a0b4a0a6",`/api/posts/${d.postId}/log-again?day_start=${encodeURIComponent(start.toISOString())}`);if(version===againVersion.current)setTarget(current=>current?.id===d.postId?{...data,saved:false,loading:false}:current);}catch(e){if(version===againVersion.current){setTarget(current=>current?.id===d.postId?{...current,loading:true,loadError:e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : e instanceof DisplayError?e.message:t('mealLoadFailed')}:current);}}};
 const home=()=>{setOpen(false);setTarget(null);setRename(null);};
 window.addEventListener('close-sheets',home);window.addEventListener('open-saved',show);window.addEventListener('open-entry',entry);window.addEventListener('save-meal',save);window.addEventListener('log-again',again);
 registration.publish();
 return()=>{registration.release();window.removeEventListener('close-sheets',home);window.removeEventListener('open-saved',show);window.removeEventListener('open-entry',entry);window.removeEventListener('save-meal',save);window.removeEventListener('log-again',again);if(timer.current)clearTimeout(timer.current);};},[router,tc,t,refresh,tf]);
 const logNow=async(m:SavedMeal)=>{if(lock.current)return;lock.current=true;setBusyId(m.id);setError('');try{await uploadManager.postCopy({id:m.id,saved:true,eatenAt:new Date().toISOString()},m.name);setOpen(false);if(pathname!=='/')router.push('/');}catch(e){setError(e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : e instanceof DisplayError?e.message:t('mealLogFailed'));}finally{lock.current=false;setBusyId(null);}};
 return <><SavedMealsSheet open={open} onClose={()=>setOpen(false)} meals={meals} search={search} onSearch={searchSaved} hasMore={!!next} loading={loading} onMore={()=>void refresh(true).catch(e=>setError(savedLoadFailure(e,tf)))} onRetry={()=>void refresh(!!next&&meals.length>0).catch(e=>setError(savedLoadFailure(e,tf)))} onSelect={m=>{setOpen(false);setTarget({id:m.id,name:m.name,saved:true,thumbnail:m.thumbnail,items:m.items,drinks:m.drinks});}} onLog={m=>void logNow(m)} error={error} busyId={busyId}/><LogAgainSheet target={target} onClose={()=>setTarget(null)}/>{toast?<div role="status" className="fixed inset-x-inset bottom-[100px] z-[80] mx-auto flex h-[52px] max-w-phone items-center justify-between rounded-card bg-text px-4 text-comment text-surface"><span>{t('savedAs',{name:toast.name})}</span><button onClick={()=>{setRename(toast);setValue(toast.name);setToast(null);}} className="min-h-tap font-semibold">{t('rename')}</button></div>:null}{error&&!open?<div role="alert" className="fixed inset-x-inset bottom-[100px] z-[80] rounded-card bg-text p-4 text-detail text-surface">{error}<button onClick={()=>setError('')} className="ml-3">{t('dismiss')}</button></div>:null}<Sheet hideClose open={!!rename} onClose={()=>setRename(null)} label={t('renameSaved')}><div className="flex justify-between"><h2 className="text-sheet-head">{t('renameSaved')}</h2><button aria-label={t('closeRename')} onClick={()=>setRename(null)}>×</button></div><Field label={t('nameField')} autoFocus maxLength={80} value={value} onChange={e=>setValue(e.target.value)}/><Button disabled={busyId!==null} onClick={async()=>{if(!rename||lock.current)return;lock.current=true;setBusyId(rename.id);try{const updated=await request("error_0795a0b4a0a6",`/api/saved/${rename.id}`,'PATCH',{name:value});setMeals(previous=>previous.map(meal=>meal.id===updated.id?{...meal,name:updated.name}:meal));setRename(null);if(query.current&&!updated.name.toLowerCase().includes(query.current.toLowerCase()))await refresh();router.refresh();}catch(e){setError(e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : e instanceof DisplayError?e.message:t('nameSaveFailed'));}finally{lock.current=false;setBusyId(null);}}}>{t('save')}</Button></Sheet></>;
}
