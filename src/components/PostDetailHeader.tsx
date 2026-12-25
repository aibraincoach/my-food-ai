'use client';
import MealShare from '@/components/MealShare';
import {useDetailSecondary} from '@/components/DetailSecondary';
import {DisplayError} from '@/i18n/display-error';
import {useApiFailureText} from '@/i18n/api-error-text';
import {useTranslations} from 'next-intl';
import {servingsMessageValues} from '@/i18n/servings';
import type {FeedPost} from '@/lib/posts/feed';
import type {PostPresentation} from '@/lib/posts/summary-line';
import {usePostHandle,usePostAuthor,type PostAuthorRow} from '@/components/PostHandle';
import Avatar from '@/components/Avatar';
import {deviceTimeZone,useLocalDate,useLocalTime} from '@/components/LocalTime';
import PostMenu,{type PostMenuRow} from '@/components/PostMenu';
import UndoToast from '@/components/UndoToast';
import {useRouter} from 'next/navigation';
import {useRef,useState} from 'react';
import {MAX_SERVINGS,MIN_SERVINGS,parseServings,servingsLabel,stepServings} from '@/lib/posts/servings';

const SERVING_CHIPS = [
  { value: 0.25, label: '¼' },
  { value: 0.5, label: '½' },
  { value: 1, label: '1' },
  { value: 1.5, label: '1½' },
  { value: 2, label: '2' },
] as const;

function HeaderServings({postId,servings,wait=false}:{postId:string;servings:number;wait?:boolean}) {
  const apiError=useApiFailureText();
 const t=useTranslations('postMenu');
  const servingText=(value:number)=>t('servingAmount',servingsMessageValues(value));
  const router=useRouter();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const busyRef=useRef(false);
  // Done closes the box only once the number is saved, so a failure and its message stay in view.
  const closing=useRef(false);
  const [saved,setSaved]=useState(servings);
  const [draft,setDraft]=useState(servingsLabel(servings));
  const [error,setError]=useState('');
  // A typed number is saved once: by +, −, Done, Enter or leaving the control. Escape forgets it.
  const [typed,setTyped]=useState(false);
  const current=(typed?parseServings(draft):null)??saved;
  const submit=async(next:number)=>{
    if(busyRef.current)return;
    setTyped(false);setError('');
    if(next===saved)return;
    busyRef.current=true;setBusy(true);
    try{
      const response=await fetch(`/api/posts/${postId}/servings`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({servings:next})});
      if(!response.ok)throw new DisplayError(apiError((await response.json().catch(()=>null)),"route_bbb2ee989003"));
      setSaved(next);setDraft(servingsLabel(next));if(closing.current)setOpen(false);
      window.dispatchEvent(new CustomEvent('post-updated',{detail:{id:postId}}));
      router.refresh();
    }catch(e){setDraft(servingsLabel(saved));setError(e instanceof DisplayError?e.message:t('servingsFailed'));}
    finally{closing.current=false;busyRef.current=false;setBusy(false);}
  };
  const applyDraft=()=>{
    if(!typed)return true;
    const next=parseServings(draft);
    if(next===null){setTyped(false);setDraft(servingsLabel(saved));setError(t('servingsRange'));return false;}
    setDraft(servingsLabel(next));void submit(next);
    return true;
  };
  const done=()=>{
    closing.current=true;
    if(busyRef.current)return;
    const valid=applyDraft();
    if(busyRef.current)return;
    closing.current=false;if(valid)setOpen(false);
  };
  const step=(direction:1|-1)=>{const next=stepServings(current,direction);setDraft(servingsLabel(next));void submit(next);};
  if(!open){
    // #1134: a 44 px tap target whose negative margin keeps the header row's height; the name says the count it edits.
    return <button type="button" aria-label={t('editServings',{amount:servingText(saved)})} disabled={busy||wait} onClick={()=>{setOpen(true);setDraft(servingsLabel(saved));setError('');}} className="-my-3 min-h-tap shrink-0 text-handle tabular-nums disabled:opacity-50">{servingText(saved)} <span className="text-muted" aria-hidden>✎</span></button>;
  }
  // Pressing a button here keeps the cursor in the box, so the typed number isn't saved before the button acts on it.
  return <div className="flex max-w-[min(100%,14rem)] flex-col items-end gap-1" onMouseDown={event=>{if((event.target as HTMLElement).closest('button'))event.preventDefault();}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))applyDraft();}}>
    <div className="flex items-center gap-1">
      <button type="button" aria-label={t('fewerServings')} disabled={busy||current<=MIN_SERVINGS} onClick={()=>step(-1)} className="min-h-tap min-w-tap text-detail disabled:opacity-50">−</button>
      <input type="text" inputMode="decimal" aria-label={t('servingsCount')} value={draft} onChange={event=>{setDraft(event.currentTarget.value);setTyped(true);}} disabled={busy} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();applyDraft();}if(event.key==='Escape'){event.preventDefault();setTyped(false);setOpen(false);setDraft(servingsLabel(saved));setError('');}}} className="h-tap w-14 rounded-field border border-line bg-white text-center text-detail tabular-nums disabled:opacity-50"/>
      <button type="button" aria-label={t('moreServings')} disabled={busy||current>=MAX_SERVINGS} onClick={()=>step(1)} className="min-h-tap min-w-tap text-detail disabled:opacity-50">+</button>
      <button type="button" aria-label={t('closeServings')} onClick={done} className="min-h-tap px-1 text-meta text-muted">{t('done')}</button>
    </div>
    <div className="flex flex-wrap justify-end gap-1">{SERVING_CHIPS.map(chip=><button key={chip.label} type="button" disabled={busy} onClick={()=>{setDraft(chip.label);void submit(chip.value);}} className="h-8 min-w-8 rounded-field border border-line px-2 text-meta tabular-nums disabled:opacity-50">{chip.label}</button>)}</div>
    {error?<p role="alert" className="text-meta text-muted">{error}</p>:null}
  </div>;
}

export default function PostDetailHeader({owner=false,author:knownAuthor,post,postId,caption,eatenAt,handle:providedHandle,gtin,rows,saved=false,status,readOnly:givenReadOnly=false,servings,servingsWait=false,showServings:givenShowServings=false,group}:{owner?:boolean;author?:PostAuthorRow;post?:FeedPost;postId:string;caption:string;eatenAt:string;handle?:string;gtin?:string|null;rows?:PostMenuRow[];saved?:boolean;status?:string;readOnly?:boolean;servings?:number;/** The amount can be changed once the first numbers are there. */servingsWait?:boolean;showServings?:boolean;group?:{groupId:string;postIds:string[]}}) {
 const [splitToast,setSplitToast]=useState<{postIds:string[];count:number;key:number}|null>(null);
 const [splitBusy,setSplitBusy]=useState(false);
 const router=useRouter();
 const ts=useTranslations('social');
 const zone=()=>{try{return deviceTimeZone()||'UTC';}catch{return 'UTC';}};
 const refreshPosts=(ids:string[])=>{for(const id of ids)window.dispatchEvent(new CustomEvent('post-updated',{detail:{id}}));};
 const splitGroup=async()=>{
  if(!group||splitBusy)return;
  setSplitBusy(true);
  try{
   const response=await fetch('/api/meal-groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'split',groupId:group.groupId,timeZone:zone()})});
   if(!response.ok)throw Error();
   setSplitToast({postIds:group.postIds,count:group.postIds.length,key:Date.now()});
   refreshPosts(group.postIds);
   router.refresh();
  }catch{/* Keep the group as it was; nothing changes on failure. */}finally{setSplitBusy(false);}
 };
 const undoSplit=async()=>{
  if(!splitToast)return;
  try{
   const response=await fetch('/api/meal-groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'group',postIds:splitToast.postIds,timeZone:zone()})});
   if(!response.ok)throw Error();
   refreshPosts(splitToast.postIds);
   setSplitToast(null);
   router.refresh();
  }catch{/* Leave the toast so the person can retry. */}
 };
 const secondary=useDetailSecondary();
 const readOnly=secondary?secondary.data?.isDrink??true:givenReadOnly;
 const showServings=givenShowServings&&(!secondary||Boolean(secondary.data)&&!readOnly);
 const t=useTranslations('post'),tm=useTranslations('postMenu');
 const row=post as PostPresentation|undefined;
 const author=usePostAuthor(row?.user_id?{userId:row.user_id,handle:row.handle??'',avatarMediaId:row.avatar_media_id??null}:knownAuthor??null);
 const handle=usePostHandle(providedHandle??row?.handle,author.userId?{userId:author.userId,handle:author.handle,avatarMediaId:author.avatarMediaId}:null);
 const date=useLocalDate(eatenAt);const time=useLocalTime(eatenAt);
 return <>
 <div data-meal-header className="flex min-h-[52px] items-center gap-[10px] px-inset">
  <Avatar handle={handle} userId={author.userId} mediaId={author.avatarMediaId} sizePx={32} textClassName="text-avatar"/>
  <div className="min-w-0 flex-1"><div className="flex min-w-0 items-center gap-2 has-[input]:flex-wrap"><p data-i18n-stored="handle" className="min-w-0 truncate text-handle">{handle}</p>{showServings&&servings!=null?<HeaderServings key={`${postId}:${servings}`} postId={postId} servings={servings} wait={servingsWait}/>:null}</div><p className="text-label text-muted">{tm('dateTime',{date,time})}</p></div>
  {owner&&post?.visibility==='everyone'&&post.share_code&&<MealShare postId={postId} code={post.share_code} caption={caption}/>}
  <PostMenu visibility={owner?post?.visibility:undefined} postId={postId} caption={caption} eatenAt={eatenAt} gtin={gtin} groupId={group?.groupId} rows={[...(status==='ready'&&!readOnly?[{label:t('addPhoto'),onSelect:()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:false}}))}]:[]),{label:t('eatAgain'),onSelect:()=>window.dispatchEvent(new CustomEvent('log-again',{detail:{postId}}))},{label:saved?t('unsave'):t('saveMeal'),disabled:!saved&&(post?.status??status)!=='ready',onSelect:()=>window.dispatchEvent(new CustomEvent('save-meal',{detail:{postId}}))},...(owner&&group&&group.postIds.length>1?[{label:ts('splitBack',{count:group.postIds.length}),disabled:splitBusy,onSelect:()=>void splitGroup()}]:[]),...(rows??[]),{label:t('delete'),muted:true,onSelect:()=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id:postId,post}}))}]}/>
 </div>
 {splitToast&&<UndoToast key={splitToast.key} text={ts('splitDone',{count:splitToast.count})} ms={8000} placement="social" onUndo={undoSplit}/>}
 </>;
}
