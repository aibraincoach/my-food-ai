'use client';
import {onTabReturn} from '@/lib/client/tab-return';
import {useTranslations} from 'next-intl';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {requestFeedback} from '@/lib/client/feedback-batch';
import {sendFeedback,StaleFeedbackError,type Verdict} from '@/lib/posts/feedback';
import {saveFeedbackOptimistically} from '@/lib/posts/feedback-optimistic';
import {hasFeedbackError,feedbackSavePending,saveFeedbackRevision,subscribeFeedbackErrors} from '@/lib/posts/feedback-errors';
import {Icon} from '@/components/ui/Icon';
import EstimateFeedbackSheet from '@/components/EstimateFeedbackSheet';
import Link from '@/components/DeferredPrefetchLink';

const CORRECT_REASONS = new Set(['wrong_food', 'wrong_numbers']);

export default function ThumbsFeedback({postId,modelCommentId,fingerprint}:{postId:string;modelCommentId:string|null;fingerprint:string|null}){
 const t=useTranslations('postMenu');
 const router=useRouter();const [selection,setSelection]=useState<{revision:string;value:Verdict|null}|null>(null);const [pressed,setPressed]=useState<Verdict|null>(null);const [error,setError]=useState<{revision:string|null;message?:string}|null>(null); const [sheetOpen,setSheetOpen]=useState(false);const [thanks,setThanks]=useState(false);const [savedBar,setSavedBar]=useState<{showCorrect:boolean}|null>(null);
 useEffect(()=>{if(!savedBar)return;const timer=setTimeout(()=>setSavedBar(null),8000);return()=>clearTimeout(timer);},[savedBar]);
 useEffect(()=>{if(!thanks)return;const timer=setTimeout(()=>setThanks(false),8000);return()=>clearTimeout(timer);},[thanks]);
 const saving=useRef<symbol|null>(null);const revision=JSON.stringify([postId,modelCommentId,fingerprint]);const revisionRef=useRef(revision);const busy=useSyncExternalStore(subscribeFeedbackErrors,()=>feedbackSavePending(revision),()=>false);
 const verdict=selection?.revision===revision?selection.value:null;
 const currentRevision=useRef({revision,modelCommentId,fingerprint});
 const translator=useRef(t);
 useLayoutEffect(()=>{translator.current=t;},[t]);
 const storedError=useSyncExternalStore(subscribeFeedbackErrors,()=>hasFeedbackError(revision),()=>false);
 useLayoutEffect(()=>{saving.current=null;revisionRef.current=revision;currentRevision.current={revision,modelCommentId,fingerprint};return()=>{saving.current=null;revisionRef.current='';setThanks(false);};},[revision,modelCommentId,fingerprint]);
 useEffect(()=>{let live=true;
  const refresh=()=>{const displayed=currentRevision.current;void requestFeedback(postId).catch(()=>null).then(data=>{if(live&&revisionRef.current===displayed.revision&&!saving.current)setSelection({revision:displayed.revision,value:data?.model_comment_id===displayed.modelCommentId&&data?.item_fingerprint===displayed.fingerprint?data?.verdict??null:null});});};
  const onFeedback=(event:Event)=>{const detail=(event as CustomEvent).detail,current=currentRevision.current;if(detail?.postId===postId&&revisionRef.current===current.revision&&!saving.current&&detail.modelCommentId===current.modelCommentId&&detail.fingerprint===current.fingerprint){setSelection({revision:current.revision,value:detail.verdict});setError(null);}};
  const onError=(event:Event)=>{const detail=(event as CustomEvent).detail,current=currentRevision.current;if(detail?.postId===postId&&(!detail.revision||detail.revision===current.revision)&&revisionRef.current===current.revision)setError({revision:detail.stale?null:current.revision,message:detail.stale?translator.current('feedbackAnalysisChanged'):undefined});};
  const stopReturn=onTabReturn(refresh);
  window.addEventListener('post-feedback',onFeedback);window.addEventListener('feedback-error',onError);refresh();return()=>{live=false;stopReturn();window.removeEventListener('post-feedback',onFeedback);window.removeEventListener('feedback-error',onError);};
 },[postId]);
 const vote=async(value:Verdict)=>{if(!modelCommentId||!fingerprint)return;const token=Symbol();const displayedRevision=revision;
  const isCurrent=()=>saving.current===token&&revisionRef.current===displayedRevision;
  try{await saveFeedbackRevision(displayedRevision,async()=>{
   saving.current=token;setError(null);setThanks(false);
   await saveFeedbackOptimistically({previous:verdict,next:value,save:()=>sendFeedback(postId,value,modelCommentId,fingerprint),isCurrent,select:value=>setSelection({revision:displayedRevision,value})});
  });
  if(value==='up')setThanks(true);
  if(value==='down')setSheetOpen(true);
  }
  catch(error){const stale=error instanceof StaleFeedbackError;const message=stale?t('feedbackAnalysisChanged'):undefined;if(isCurrent()||stale)setError({revision:stale?null:displayedRevision,message});window.dispatchEvent(new CustomEvent('feedback-error',{detail:{postId,revision:displayedRevision,message,stale}}));if(stale)router.refresh();}
  finally{if(isCurrent())saving.current=null;}
 };
 const thumbClass=(value:Verdict)=>{
  if(!modelCommentId||!fingerprint)return 'text-faint';
  if(verdict===value||pressed===value)return 'text-text';
  return 'text-text';
 };
 const revisionPayload=modelCommentId&&fingerprint?{modelCommentId,fingerprint}:null;

 return <div>
  <div className="flex items-center justify-between gap-3">
    <p className="min-w-0 flex-1 text-[13px] text-muted">{t('estimateRightQuestion')}</p>
    <div className="flex shrink-0 items-center gap-[18px]">{(['up','down']as const).map(value=><button key={value} type="button" disabled={!modelCommentId||!fingerprint} aria-busy={busy} aria-label={value==='up'?t('acceptAnalysis'):t('correctAnalysis')} aria-pressed={verdict===value} className={`-m-[10px] flex size-11 items-center justify-center ${thumbClass(value)}`} onPointerDown={()=>{if(modelCommentId&&fingerprint)setPressed(value);}} onPointerUp={()=>setPressed(null)} onPointerLeave={()=>setPressed(null)} onClick={()=>{void vote(value);}}><Icon name="thumb" down={value==='down'} size={24} fill={verdict===value||pressed===value?'currentColor':'none'}/></button>)}</div>
  </div>
  {thanks&&verdict==='up'?<div role="status" className="fixed inset-x-inset bottom-[calc(100px+env(safe-area-inset-bottom))] z-[80] mx-auto flex h-[52px] max-w-phone items-center rounded-card bg-text px-4 text-comment text-surface">
    <span>{t('estimateThanksSaved')}</span>
  </div>:null}
  {error&&(error.revision===null||error.revision===revision)||storedError?<p role="alert" className="mt-1 text-meta text-muted">{error&&(error.revision===null||error.revision===revision)?(error.message??t('feedbackSaveFailed')):t('feedbackSaveFailed')}</p>:null}
  <EstimateFeedbackSheet
    postId={postId}
    revision={revisionPayload}
    open={sheetOpen&&Boolean(revisionPayload)}
    onClose={()=>setSheetOpen(false)}
    onSent={(reasons)=>{setSheetOpen(false);setSavedBar({showCorrect:reasons.some((reason)=>CORRECT_REASONS.has(reason))});}}
  />
  {savedBar?<div role="status" className="fixed inset-x-inset bottom-[calc(100px+env(safe-area-inset-bottom))] z-[80] mx-auto flex h-[52px] max-w-phone items-center justify-between rounded-card bg-text px-4 text-comment text-surface">
    <span>{t('estimateThanksSaved')}</span>
    {savedBar.showCorrect?<Link href={`/posts/${postId}`} className="min-h-tap shrink-0 px-2 font-semibold underline underline-offset-2">{t('estimateCorrectIt')}</Link>:null}
  </div>:null}
 </div>;


}