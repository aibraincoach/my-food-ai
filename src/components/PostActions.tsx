'use client';
import MealShare from '@/components/MealShare';
import {focusCommentField} from '@/lib/ui/focus-comment';
import {useDetailSecondary} from '@/components/DetailSecondary';
import {useTranslations} from 'next-intl';
import Link from '@/components/DeferredPrefetchLink';
import {useEffect,useRef,useState} from 'react';
import {actionRowDots,type ActionRowBounds} from '@/lib/ui/post-action-dots';
import ThumbsFeedback from '@/components/ThumbsFeedback';
import {beginBookmark,finishBookmark} from '@/lib/posts/save-optimistic';
import type {FeedPost} from '@/lib/posts/feed';
import { Icon } from '@/components/ui/Icon';
export function postAction(name:string,postId:string) { window.dispatchEvent(new CustomEvent(name,{detail:{postId}})); }
export type NoticeKey='cannotSave'|'analysisFailed'|'answerFirst'|'analysisPending';
export function emitSaveMealBlocked(postId:string,messageKey:NoticeKey){window.dispatchEvent(new CustomEvent('save-meal-blocked',{detail:{postId,messageKey}}));}
export default function PostActions({postId,modelCommentId,fingerprint,drink:givenDrink=false,saved=false,slides=1,index=0,detail=false,owner=false,post,status}:{owner?:boolean;post?:FeedPost;status?:string;postId:string;modelCommentId:string|null;fingerprint:string|null;drink?:boolean;saved?:boolean;slides?:number;index?:number;detail?:boolean}) {
 const secondary=useDetailSecondary();
 const drink=secondary?secondary.data?.isDrink??true:givenDrink;
 const commentable=owner&&!drink; // The meal page has a comment box only for its owner's food.
  const t=useTranslations('postMenu'),tp=useTranslations('post');
  const ready=(post?.status??status)==='ready';
  const shareCode=!detail&&ready&&post?.visibility==='everyone'?post.share_code:undefined;
  const ref=useRef<HTMLDivElement>(null),[bounds,setBounds]=useState<ActionRowBounds|null>(null);
  useEffect(()=>{if(slides<2)return;const element=ref.current;if(!element)return;
   const left=[...element.querySelectorAll<HTMLElement>('[data-post-action-left]')],right=[...element.querySelectorAll<HTMLElement>('[data-post-action-right]')];
   const measure=()=>{const box=element.getBoundingClientRect(),next={width:box.width,leftEnd:Math.max(0,...left.map(node=>node.getBoundingClientRect().right-box.left)),rightStart:Math.min(box.width,...right.map(node=>node.getBoundingClientRect().left-box.left))};setBounds(previous=>previous&&previous.width===next.width&&previous.leftEnd===next.leftEnd&&previous.rightStart===next.rightStart?previous:next);};
   measure();const observer=new ResizeObserver(measure);for(const node of [element,...left,...right])observer.observe(node);return()=>observer.disconnect();
  },[slides,detail,drink,commentable,ready,shareCode]);
  const [bookmark,setBookmark]=useState({id:post?.saved_meal_id??(saved?'unknown':null) as string|null,pending:false});
  const bookmarkRef=useRef(bookmark);useEffect(()=>{bookmarkRef.current=bookmark;},[bookmark]);
  const waitCleanupRef=useRef<(() => void)|null>(null);
  const [notice,setNoticeError]=useState<{key:NoticeKey}|null>(null);
  useEffect(()=>()=>{waitCleanupRef.current?.();},[]);
  useEffect(()=>{const receive=(event:Event)=>{const d=(event as CustomEvent<{postId:string;savedMealId?:string|null;failed?:boolean}>).detail;if(d?.postId!==postId)return;const next=finishBookmark({id:d.savedMealId??null,pending:false},d.savedMealId??null,Boolean(d.failed));bookmarkRef.current=next;setBookmark(next);if(!d.failed)setNoticeError(null);};const refused=(event:Event)=>{const d=(event as CustomEvent<{postId?:string;messageKey?:NoticeKey}>).detail;if(d?.postId===postId)setNoticeError({key:d.messageKey??'cannotSave'});};const starting=(event:Event)=>{const d=(event as CustomEvent<{postId:string}>).detail;if(d?.postId!==postId||bookmarkRef.current.pending)return;const next=beginBookmark(bookmarkRef.current);bookmarkRef.current=next;setBookmark(next);};window.addEventListener('save-meal-result',receive);window.addEventListener('save-meal',starting);window.addEventListener('save-meal-blocked',refused);return()=>{window.removeEventListener('save-meal-result',receive);window.removeEventListener('save-meal',starting);window.removeEventListener('save-meal-blocked',refused);};},[postId]);
  const visibleSaved=bookmark.pending?Boolean(bookmark.id):bookmark.id==='unknown'?saved:Boolean(bookmark.id);
  const save=()=>{if(bookmarkRef.current.pending)return;const previous=bookmarkRef.current;const postStatus=post?.status??status;
   const detail={postId,savedMealId:previous.id,previousSaved:visibleSaved};
   if(visibleSaved){const next=beginBookmark({...previous,id:previous.id});bookmarkRef.current=next;setBookmark(next);window.dispatchEvent(new CustomEvent('save-meal',{detail}));return;}
   if(postStatus==='failed'){window.dispatchEvent(new CustomEvent('save-meal-result',{detail:{postId,savedMealId:null,failed:true}}));emitSaveMealBlocked(postId,'analysisFailed');return;}
   if(postStatus==='needs_input'){emitSaveMealBlocked(postId,'answerFirst');return;}
   if(!ready){
     waitCleanupRef.current?.();
     const next=beginBookmark({...previous,id:null});bookmarkRef.current=next;setBookmark(next);
     const cleanup=()=>{window.removeEventListener('post-settled',onSettled);window.removeEventListener('post-ready',onReady);clearTimeout(cap);waitCleanupRef.current=null;};
     waitCleanupRef.current=cleanup;
     const revert=()=>{cleanup();const restored=finishBookmark({id:previous.id,pending:false},previous.id,false);bookmarkRef.current=restored;setBookmark(restored);emitSaveMealBlocked(postId,'analysisPending');};
     const cap=setTimeout(revert,120_000);
     const onReady=(event:Event)=>{const d=(event as CustomEvent<{id?:string}>).detail;if(d?.id!==postId)return;cleanup();window.dispatchEvent(new CustomEvent('save-meal',{detail}));};
     const onSettled=(event:Event)=>{const settled=(event as CustomEvent<{id?:string;status?:string}>).detail;if(settled?.id!==postId)return;cleanup();if(settled?.status==='ready'){window.dispatchEvent(new CustomEvent('save-meal',{detail}));return;}window.dispatchEvent(new CustomEvent('save-meal-result',{detail:{postId,savedMealId:null,failed:true}}));emitSaveMealBlocked(postId,'analysisFailed');};
     window.addEventListener('post-settled',onSettled);window.addEventListener('post-ready',onReady);return;}
   const next=beginBookmark({...previous,id:null});bookmarkRef.current=next;setBookmark(next);
   window.dispatchEvent(new CustomEvent('save-meal',{detail}));
  };
  const dots=actionRowDots(bounds,slides);
  return <><div ref={ref} className={`relative flex items-center gap-[18px] px-inset pt-[10px] ${detail?"pb-[6px]":"pb-1"}`}>
    {!drink && <div className="w-[66px] shrink-0" data-feedback-slot data-post-action-left>{ready?<ThumbsFeedback postId={postId} modelCommentId={modelCommentId} fingerprint={fingerprint} compact />:<span aria-hidden="true" className="block h-6"/>}</div>}
    {detail?commentable&&<button type="button" data-post-action-left aria-label={t('commentOrCorrect')} className="-m-[10px] flex size-11 items-center justify-center" onClick={focusCommentField}><Icon name="comment" /></button>
     :<Link prefetch={ready?undefined:false} data-post-action-left href={`/posts/${postId}?reply=1`} aria-label={t('commentOrCorrect')} className="-m-[10px] flex size-11 items-center justify-center"><Icon name="comment" /></Link>}
    <button type="button" data-post-action-left aria-label={tp('eatAgain')} className="-m-[10px] flex size-11 items-center justify-center" onClick={()=>window.dispatchEvent(new CustomEvent('log-again',{detail:{postId,post}}))}><Icon name="log-again" /></button>
    {!detail&&<Link data-post-action-left prefetch={ready?undefined:false} href={`/posts/${postId}`} className="-my-[10px] flex h-11 items-center text-detail text-muted">{t('details')}</Link>}
    {dots&&<div className="pointer-events-none absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[5px] overflow-hidden" style={{left:dots.center,width:dots.width}} aria-hidden="true">{Array.from({length:slides},(_,i)=><span key={i} className={`size-[6px] shrink-0 rounded-circle ${i===index?'bg-text':'bg-ring'}`} />)}</div>}
    <button type="button" data-post-action-right aria-label={visibleSaved?t('unsaveMeal'):tp('saveMeal')} aria-pressed={visibleSaved} className={`-my-[10px] ml-auto flex size-11 items-center justify-center text-text`} onClick={save}><Icon name="bookmark" active={visibleSaved} /></button>
    {shareCode&&<div data-post-action-right className="shrink-0"><MealShare postId={postId} code={shareCode} caption={post?.caption??''}/></div>}
  </div>{notice&&!ready?<p role="alert" className="px-inset pb-1 text-detail text-muted">{t(notice.key)}</p>:null}</>;
}
