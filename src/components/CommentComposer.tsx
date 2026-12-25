'use client';
import {DisplayError} from '@/i18n/display-error';
import {useApiFailureText} from '@/i18n/api-error-text';
import {useTranslations} from 'next-intl';
import {useEffect,useRef,useState} from 'react';
import VoiceRecorder from '@/components/VoiceRecorder';
import {useSearchParams} from 'next/navigation';
import {focusCommentField} from '@/lib/ui/focus-comment';
import {usePostHandle} from '@/components/PostHandle';
export type CommentRow={id:string;author:'user'|'model';body:string|null;message?:unknown;media_id?:string|null;created_at:string;reverted_at?:string|null};
const MAX_COMMENT=4000;
export default function CommentComposer({postId,mediaId,aboutPhotoLabel,onClearMedia,onPosted}:{postId:string;mediaId?:string|null;aboutPhotoLabel?:string|null;onClearMedia?:()=>void;onPosted:(comment:CommentRow)=>void}){
 const apiError=useApiFailureText();
 const t=useTranslations('thread');
 const handle=usePostHandle();
 const [text,setText]=useState(''); const [busy,setBusy]=useState(false); const posting=useRef(false);
 const [voiceBusy,setVoiceBusy]=useState(false);const voicePending=useRef(false);
 const [error,setError]=useState(''); const ref=useRef<HTMLInputElement>(null); const params=useSearchParams();
 useEffect(()=>{if(params?.get('reply')==='1')focusCommentField();},[params]);
 // Dictation is kept whole; only sending waits until it fits.
 const excess=Math.max(0,text.trim().length-MAX_COMMENT);
 return <form className="flex flex-wrap items-center gap-2 py-sheet-top" onSubmit={async(event)=>{
  event.preventDefault(); if(posting.current||voicePending.current||!text.trim()||excess)return;
  posting.current=true;setBusy(true);setError('');
  try{const response=await fetch(`/api/posts/${postId}/comments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:text.trim(),...(mediaId?{mediaId}: {})})});
   const body=await response.json();if(!response.ok)throw new DisplayError(apiError(body,"route_7d219d547f2c"));
   setText('');onPosted(body.comment);
  }catch(cause){setError(cause instanceof DisplayError?cause.message:t('commentSendFailed'));}
  finally{posting.current=false;setBusy(false);}
 }}>
  <span className="flex size-7 shrink-0 items-center justify-center rounded-circle bg-field text-avatar-sm">{handle.slice(0,1).toUpperCase()}</span>
  <div className="min-w-0 flex-1">
   {aboutPhotoLabel && <p className="mb-1 flex items-center gap-2 text-meta text-muted"><span>{aboutPhotoLabel}</span>{onClearMedia && <button type="button" className="min-h-tap px-1" aria-label={t('clearAboutPhoto')} onClick={onClearMedia}>×</button>}</p>}
   <input id="comment-field" ref={ref} value={text} onChange={e=>setText(e.target.value)} aria-invalid={excess>0} aria-describedby={excess>0?'comment-too-long':undefined} disabled={busy} aria-label={t('commentOrCorrect')} placeholder={t('commentPlaceholder')} className="h-10 w-full rounded-[20px] border border-line bg-white px-[14px] text-comment outline-none focus:border-text" />
  </div>
  <VoiceRecorder postId={postId} disabled={busy} onActiveChange={active=>{voicePending.current=active;setVoiceBusy(active);}} onTranscript={transcript=>{setText(current=>`${current}${current.trim()?" ":""}${transcript}`);ref.current?.focus();}} />
  <button type="submit" disabled={busy||voiceBusy||!text.trim()||excess>0} aria-label={t('sendComment')} className="flex min-h-tap min-w-tap items-center justify-center rounded-circle bg-text text-surface disabled:opacity-40"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7"/></svg></button>
  {excess>0?<p id="comment-too-long" role="status" className="w-full text-meta text-muted">{t('commentTooLong',{count:excess})}</p>:null}
  {error?<p role="alert" className="w-full text-meta text-muted">{error}</p>:null}
 </form>;
}
