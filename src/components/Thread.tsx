'use client';
import {APP_NAME} from '@/lib/brand';
import {noticeSecondary} from '@/components/OwnerMealNotices';
import {useDetailSecondary} from '@/components/DetailSecondary';
import {readWineCorrection} from '@/lib/intake/wine-correction';
import {readDrinkCorrection} from '@/lib/intake/meal-drink-correction';
import {onTabReturn} from '@/lib/client/tab-return';
import {requestFeedback} from '@/lib/client/feedback-batch';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import UndoToast from '@/components/UndoToast';
import {delayAction} from '@/lib/posts/delayed-action';
import FirstRunHint from '@/components/FirstRunHint';
import {useRemovalMenus} from '@/components/useRemovalMenus';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {commentText} from '@/lib/posts/comment-message';
import {readPostComments} from '@/lib/posts/timeline';
import {useRouter} from 'next/navigation';
import {correctionFeedback} from '@/lib/posts/correction-feedback';
import {failureMessageKey} from '@/lib/worker/failure-message';
import {createClient} from '@/lib/supabase/client';
import CommentComposer,{type CommentRow} from '@/components/CommentComposer';
import {LocalTime} from '@/components/LocalTime';
import {usePostHandle} from '@/components/PostHandle';
const sort=(rows:CommentRow[])=>rows.toSorted((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
export default function Thread({postId,readOnly:givenReadOnly=false,mealOwner=false,sourcePostId,desktopActions,fingerprint=null,initialComments,status,initialized,failReason=null,commentsError=false,photoOrder=[]}:{photoOrder?:string[];mealOwner?:boolean;commentsError?:boolean;initialComments:CommentRow[];status:string;initialized:boolean;failReason?:string|null;desktopActions?:ReactNode;postId:string;readOnly?:boolean;sourcePostId?:string|null;fingerprint?:string|null}){
 const failureText=(reason:string|null)=>{const key=failureMessageKey(reason);return key==='capture.error_addfb9998f48'?capture('error_addfb9998f48'):tp(key)};
 const secondary=useDetailSecondary();
 const readOnly=secondary?secondary.data?.isDrink??true:givenReadOnly;
 const tn=useTranslations('nutrition'),t=useTranslations('thread'),tp=useTranslations('post'),tm=useTranslations('postMenu'),capture=useTranslations('capture'),locale=useLocale() as Locale;
 const menus=useRef<HTMLElement>(null);useRemovalMenus(menus);
 const handle=usePostHandle();
 const [accepted,setAccepted]=useState<string|null>(null);
 const router=useRouter();
 const [rows,setRows]=useState<CommentRow[]>(initialComments);const [error,setError]=useState<{key:'loadFailed'|'updateFailed'|'drinkCorrectionNotExact'|'removeFailedRetry'|'removeFailed'}|{failureReason:string|null}|{retry:true}|null>(commentsError?{key:'loadFailed'}:correctionFeedback(status)==='failed'?((failureMessageKey(failReason)==='capture.error_addfb9998f48'||failReason==='leftovers_photo_mismatch'||failReason==='leftovers_quantity_unrepresentable')?{failureReason:failReason}:initialized?{key:failReason==='drink_correction_not_exact'?'drinkCorrectionNotExact':'updateFailed'}:{failureReason:failReason}):null);const [waiting,setWaiting]=useState(correctionFeedback(status)==='waiting');const [failed,setFailed]=useState(correctionFeedback(status)==='failed');const [retrying,setRetrying]=useState(false);
 const wake=useRef<()=>void>(()=>{});
 const [loaded,setLoaded]=useState(true);
 const [seed,setSeed]=useState(initialComments);
 if(seed!==initialComments){setSeed(initialComments);setRows(old=>sort([...new Map([...old,...initialComments].map(row=>[row.id,row])).values()]));const feedback=correctionFeedback(status);setWaiting(feedback==='waiting');setFailed(feedback==='failed');setError(commentsError?{key:'loadFailed'}:feedback==='failed'?((failureMessageKey(failReason)==='capture.error_addfb9998f48'||failReason==='leftovers_photo_mismatch'||failReason==='leftovers_quantity_unrepresentable')?{failureReason:failReason}:initialized?{key:failReason==='drink_correction_not_exact'?'drinkCorrectionNotExact':'updateFailed'}:{failureReason:failReason}):null);}
 // A meal that never got numbers says so in one box, above the comments.
 const boxed=mealOwner&&status==='failed'&&!initialized;
 const append=useCallback((row:CommentRow)=>{setRows(old=>sort([...old.filter(r=>r.id!==row.id),row]));setWaiting(row.author==='user');if(row.media_id)window.dispatchEvent(new CustomEvent('meal-comment-media',{detail:{postId,mediaId:row.media_id}}));wake.current();},[postId]);
 useEffect(()=>{
  const client=createClient();let live=true;let inFlight=false;let again=false;
  const readFeedback=async()=>{try{
   const verdict=await requestFeedback(postId);
   if(live)setAccepted(fingerprint!==null&&verdict?.verdict==='up'&&verdict.item_fingerprint===fingerprint?verdict.model_comment_id:null);
  }catch{if(live)setError({key:'loadFailed'});}};
  // Always a full, ordered read: a comment can commit with an earlier timestamp than one already seen.
  const load=async()=>{if(inFlight){again=true;return;}inFlight=true;try{
   const data=await readPostComments(client,postId);
   if(!live)return;
   setRows(old=>sort([...new Map([...old,...data].map(row=>[row.id,row])).values()]));
  }catch{if(live)setError({key:'loadFailed'});}finally{if(live)setLoaded(true);inFlight=false;if(again&&live){again=false;void load();}}};
  const channel=client.channel(`thread-${postId}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'post_comments',filter:`post_id=eq.${postId}`},()=>{void load();}).on('postgres_changes',{event:'UPDATE',schema:'public',table:'post_comments',filter:`post_id=eq.${postId}`},()=>{void load();}).subscribe();
  const stopReturn=onTabReturn(()=>{void readFeedback();});
  wake.current=()=>{void load();};
  void readFeedback();
  return()=>{live=false;wake.current=()=>{};stopReturn();void client.removeChannel(channel);};
 },[postId,router,fingerprint]);
 const [composerMediaId,setComposerMediaId]=useState<string|null>(()=>photoOrder.length>1?photoOrder[0]??null:null);
 useEffect(()=>{
  const onPhoto=(event:Event)=>{const detail=(event as CustomEvent<{postId:string;index:number;mediaId:string|null}>).detail;if(detail.postId!==postId)return;setComposerMediaId(detail.mediaId);};
  window.addEventListener('meal-photo-active',onPhoto);return()=>window.removeEventListener('meal-photo-active',onPhoto);
 },[postId]);
 const photoNumber=(mediaId:string|null|undefined)=>{if(!mediaId)return null;const index=photoOrder.indexOf(mediaId);return index>=0?index+1:null;};
 const [toast,setToast]=useState<{key:number;undo:()=>void}|null>(null);
 const [pendingRemovals,setPendingRemovals]=useState<string[]>([]);
 const pendingRemovalIds=useRef(new Set<string>());
 const removeCorrection=(commentId:string)=>{
  if(pendingRemovalIds.current.size)return;
  pendingRemovalIds.current.add(commentId);setError(null);setPendingRemovals(old=>[...old,commentId]);
  const restore=()=>{pendingRemovalIds.current.delete(commentId);setPendingRemovals(old=>old.filter(id=>id!==commentId));};
  const action=delayAction(6000,async keepalive=>{
   try{
    const response=await fetch(`/api/posts/${postId}/comments/${commentId}/revert`,{method:'POST',keepalive});
    if(!response.ok){restore();setError({key:'removeFailedRetry'});return;}
    setRows(old=>old.map(row=>row.id===commentId?{...row,reverted_at:new Date().toISOString()}:row));restore();
    setWaiting(true);window.dispatchEvent(new CustomEvent('correction-reverted',{detail:{id:postId,commentId}}));router.refresh();wake.current();
   }catch{restore();setError({key:'removeFailed'});}
  });
  setToast(previous=>({key:(previous?.key??0)+1,undo:()=>{action.undo();restore();setToast(null);}}));
 };
 const retry=async()=>{setRetrying(true);try{const response=await fetch(`/api/posts/${postId}/retry`,{method:'POST'});if(!response.ok)throw new Error('retry failed');setFailed(false);setError(null);setWaiting(true);router.refresh();wake.current();}catch{setError({retry:true});}finally{setRetrying(false);}};
 return <section data-thread-loaded={loaded} ref={menus} aria-label={t('mealComments')} className="relative px-inset pt-[14px]">
  {sourcePostId?<p className="mb-[10px] text-meta text-muted">{t('loggedAgain')}</p>:null}
  <h2 className="mb-[10px] text-handle">{t.rich('commentsCount',{count:rows.length,amount:formatNumber(locale,rows.length,{useGrouping:false}),number:chunks=><span className="font-normal text-muted">{chunks}</span>})}</h2>
  <div aria-live="polite" className="flex flex-col gap-[10px]">{rows.filter(row=>!pendingRemovals.includes(row.id)).map(row=><div key={row.id} className="flex items-start gap-[10px]">
    <span className={`flex size-7 shrink-0 items-center justify-center rounded-circle text-avatar-sm ${row.author==='model'?'bg-text text-surface':'bg-field text-text'}`}>{row.author==='model'?t('aiAvatar'):handle.slice(0,1).toUpperCase()}</span>
    <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-detail leading-[1.45] ${row.reverted_at?'text-muted':''}`}><span className="font-semibold" data-i18n-stored="author">{row.author==='model'?APP_NAME:handle}</span>{(()=>{const n=photoNumber(row.media_id);if(!n)return null;const mark=mealOwner&&row.author==='user'?'aboutPhoto':'photoMark';return <button type="button" className="ml-2 text-meta text-accent underline" onClick={()=>window.dispatchEvent(new CustomEvent('meal-photo-go',{detail:{postId,mediaId:row.media_id}}))}>{t(mark,{number:formatNumber(locale,n,{useGrouping:false})})}</button>;})()} <span data-i18n-stored={row.message!=null||row.author==='user'&&(readDrinkCorrection(row.body??'')||readWineCorrection(row.body??''))?undefined:'comment'}>{(()=>{const wine=row.author==='user'?readWineCorrection(row.body??''):null;if(wine)return t('wineVolumeChanged',{name:wine.previousName,ml:wine.ml});const drink=row.author==='user'?readDrinkCorrection(row.body??''):null;return drink?t('drinkChanged',{name:drink.name,ml:drink.ml,mg:drink.caffeineMg} ):commentText(row,tn,locale);})()}</span> <span className="whitespace-nowrap text-muted"><LocalTime value={row.created_at}/></span>{row.reverted_at?<span className="block text-meta text-muted">{t('removed')}</span>:row.author==='user'&&!readOnly?<details data-removal-menu className="inline-block"><summary className="ml-2 cursor-pointer list-none text-meta text-muted underline">{t('remove')}</summary><div className="absolute right-4 z-30 w-[230px] rounded-card border border-hairline bg-surface p-[6px] text-[15px] text-text" style={{boxShadow:'var(--color-shadow-pill)'}}><button type="button" onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void removeCorrection(row.id);}} className="h-tap w-full border-b border-hairline px-[10px] text-left" style={{color:'var(--color-accent-deep)'}}>{t('removeCorrection')}</button><span className="block px-[10px] py-2 text-meta text-muted">{t('removeExplanation')}</span><button type="button" onClick={event=>event.currentTarget.closest('details')?.removeAttribute('open')} className="h-tap w-full px-[10px] text-left">{tm('cancel')}</button></div></details>:null}{accepted===row.id?<span className="ml-2 text-meta text-muted">{t('accepted')}</span>:null}</p>
  </div>)}</div>
  {waiting&&!(mealOwner&&['queued','processing'].includes(status??''))?<p role="status" className="py-grid text-meta text-muted">{t('updating')}</p>:null}
  {error&&'key'in error&&error.key==='drinkCorrectionNotExact'?<div role="alert" className="my-3 rounded-card bg-text p-4 text-detail text-surface"><p>{t(error.key)}</p><button type="button" disabled={retrying} onClick={retry} className="mt-2 min-h-tap rounded-pill border border-current px-5 text-detail font-semibold">{retrying?tp('retrying'):tp('tryAgain')}</button></div>:error&&!(boxed&&failed&&!('key'in error&&error.key==='loadFailed'))?<p role="status" className={'phrases '+(failed&&mealOwner?'text-detail text-[#4A4741]':'text-meta text-muted')}>{'key'in error?t(error.key):'failureReason'in error?<span>{failureText(error.failureReason)}</span>:tp('retryAttemptFailed')}</p>:null}
  {toast&&<UndoToast key={toast.key} text={t('correctionRemoved')} onUndo={toast.undo} ms={6000}/>}
  <FirstRunHint hint="thread" />
  {failed&&!boxed&&!(error&&'key'in error&&error.key==='drinkCorrectionNotExact')?<button type="button" disabled={retrying} onClick={retry} className={noticeSecondary+' mt-2'}>{retrying?tp('retrying'):tp('tryAgain')}</button>:null}
  {desktopActions}
  {secondary&&!secondary.data?null:readOnly ? <p className="text-meta text-muted">{t('drinkRecorded')}</p> : <CommentComposer postId={postId} mediaId={photoOrder.length>1?composerMediaId:undefined} aboutPhotoLabel={(()=>{const n=photoOrder.length>1&&composerMediaId?photoNumber(composerMediaId):null;return n?t('aboutPhoto',{number:formatNumber(locale,n,{useGrouping:false})}):null;})()} onClearMedia={photoOrder.length>1?()=>setComposerMediaId(null):undefined} onPosted={append}/>}
 </section>;
}
