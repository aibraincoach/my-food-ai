/* eslint-disable @next/next/no-img-element -- Private owner images bypass paid optimization. */
'use client';
import {useFailureMessages} from '@/i18n/failure-messages';
import {captureFailureText} from '@/lib/posts/capture-failure';
import {useTranslations} from 'next-intl';
import {useState,type ReactNode} from 'react';
import DoubleTap from './DoubleTap';
import Link from 'next/link';
import type {FeedPost} from '@/lib/posts/feed';
import {uploadManager,type UploadState} from '@/lib/posts/upload-manager';
import UploadBar from './UploadBar';

function UploadFailed({upload}:{upload:UploadState}){
 const tf=useFailureMessages(),t=useTranslations('capture');
 if(upload.postId||upload.state!=='failed')return null;
 return <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface/[0.94] px-6 text-center"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M6 18a4 4 0 0 1-1-8 7 7 0 0 1 13-1 4.5 4.5 0 0 1 0 9M12 10v4m0 2v1"/></svg><p className="text-[17px] font-semibold">{upload.kind?t('save_not_confirmed'):t('upload_failed')}</p><p className="text-body">{captureFailureText(upload.failure,tf)??(upload.error==='dropped'?t('the_connection_dropped'):upload.error==='too_large'?t('the_photo_is_too_large'):t('the_server_didn_t_respond'))}</p><button className="mt-2 h-12 rounded-pill bg-text px-8 text-body font-semibold text-surface" onClick={()=>uploadManager.retry(upload.operationId)}>{t('try_again')}</button>{upload.attachment&&<button className="min-h-tap px-4 text-body text-muted" onClick={()=>{void uploadManager.remove(upload.operationId).catch(()=>{});}}>{t('remove')}</button>}</div>;
}
/** A photo on its way to an existing meal: the last slide, until the meal's own list has it. */
export function AddedPhotoSlide({upload}:{upload:UploadState}){
 const t=useTranslations('capture');
 return <div data-added-photo className="relative aspect-square w-full shrink-0 snap-center overflow-hidden"><img src={upload.previewUrl} alt={t('meal_photo')} className="size-full object-cover"/><UploadFailed upload={upload}/>{!upload.postId&&<UploadBar upload={upload}/>}</div>;
}
export function UploadMedia({upload,post,nutrition,onIndexChange}:{upload:UploadState;post:FeedPost;nutrition?:ReactNode;onIndexChange?:(index:number)=>void}){
 const t=useTranslations('capture');
 const pending=!upload.postId,ready=post.status==='ready';
 const slides:FeedPost['slides']=pending?[]:[...post.slides.slice(1),...(ready&&!post.slides.some(slide=>slide.kind==='card')?[{url:'',kind:'card' as const}]:[])];
 return <div className="flex snap-x snap-mandatory overflow-x-auto" aria-label={t('meal_photos')} onScroll={event=>onIndexChange?.(Math.round(event.currentTarget.scrollLeft/event.currentTarget.clientWidth))} tabIndex={0}><div className={`relative w-full shrink-0 snap-center overflow-hidden ${pending?'h-[340px]':'aspect-square'}`}>{/* Keep this image mounted across publication and card hydration. */}<div inert={pending} className="size-full"><DoubleTap postId={post.id} href={upload.postId?`/posts/${upload.postId}`:undefined} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null}><img src={upload.previewUrl} alt={upload.caption||t('meal_photo')} className="size-full object-cover"/></DoubleTap></div><UploadFailed upload={upload}/>{pending&&<UploadBar upload={upload}/>}</div>{slides.map((slide,index)=><div key={slide.kind==='card'?`card-${index}`:slide.url} className="relative aspect-square w-full shrink-0 snap-center">{slide.kind==='card'?<Link href={`/posts/${post.id}`} aria-label={t('open_meal_details')} className="block size-full">{nutrition}</Link>:<DoubleTap postId={post.id} href={`/posts/${post.id}`} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null}><img src={slide.url} alt={t('meal_photo_v0', {v0: index+2})} className="size-full object-cover"/></DoubleTap>}{slide.not_eaten&&<span className="absolute bottom-3 left-3 rounded-field bg-text px-3 py-[6px] text-slide-label text-surface">{t('leftovers')}</span>}</div>)}{!pending&&ready&&<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:post.id,notEaten:true}}))} className="flex aspect-square w-full shrink-0 snap-center flex-col items-center justify-center gap-3 bg-surface text-text" aria-label={t('add_a_photo_of_the_leftovers')}><span className="flex size-16 items-center justify-center rounded-card border-[1.5px] border-dashed border-ring text-[28px]">+</span><span className="text-body">{t('add_a_photo')}</span><span className="text-detail text-muted">{t('leftovers')}</span></button>}</div>;
}
export function UploadMenu({upload}:{upload:UploadState}){
 const t=useTranslations('capture');
 const [open,setOpen]=useState(false),[editing,setEditing]=useState(false),[caption,setCaption]=useState(upload.caption);
 return <div className="relative"><button aria-label={t('post_menu')} className="size-tap text-xl" onClick={()=>setOpen(!open)}>···</button>{open&&<div className="absolute right-0 z-10 w-[230px] overflow-hidden rounded-card bg-surface shadow-pill"><button className="min-h-tap w-full border-b border-hairline px-4 text-left text-body" onClick={()=>{setOpen(false);void uploadManager.remove(upload.operationId);}}>{t('delete')}</button><button className="min-h-tap w-full px-4 text-left text-body" onClick={()=>{setOpen(false);setEditing(true);}}>{t('edit_caption')}</button></div>}{editing&&<div className="fixed inset-0 z-50 flex items-end bg-black/30" role="dialog" aria-label={t('edit_caption')}><div className="mx-auto w-full max-w-phone rounded-t-card bg-surface p-5"><textarea aria-label={t('caption')} maxLength={2000} value={caption} onChange={event=>setCaption(event.target.value)} className="min-h-24 w-full rounded-field bg-field p-3"/><button className="mt-3 h-12 w-full rounded-pill bg-text text-surface" onClick={()=>{uploadManager.update(upload.operationId,{caption});setEditing(false);}}>{t('save')}</button><button className="min-h-tap w-full" onClick={()=>setEditing(false)}>{t('cancel')}</button></div></div>}</div>;
}
