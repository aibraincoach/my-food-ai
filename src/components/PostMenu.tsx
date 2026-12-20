'use client';
import {useApiFailureText} from '@/i18n/api-error-text';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import {useTranslations} from 'next-intl';
import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {Sheet} from '@/components/ui/Sheet';
import PrivateMealLink from '@/components/PrivateMealLink';
import MealVisibilityControl from '@/components/social/MealVisibilityControl';
import type {MealVisibility} from '@/lib/social/visibility';
import EatenAtEditor from '@/components/EatenAtEditor';
import {MAX_CAPTION_LENGTH} from '@/lib/posts/caption';
import {updateCaption} from '@/lib/posts/caption-client';
import {useLocalTime} from '@/components/LocalTime';
const menuRow = 'flex h-tap w-full items-center justify-between gap-2 border-b border-hairline px-[10px] text-left text-[15px] last:border-b-0 active:bg-field';
export type PostMenuRow={label:string;disabled?:boolean;muted?:boolean;detail?:string;onSelect?:()=>void;onClick?:()=>void};
export default function PostMenu({postId,caption,eatenAt,rows=[],gtin,visibility,groupId}:{postId:string;caption:string;eatenAt?:string;rows?:PostMenuRow[];gtin?:string|null;visibility?:MealVisibility;groupId?:string}) {
 const t=useTranslations('postMenu');
 const apiError=useApiFailureText();
 const router=useRouter();const menu=useRef<HTMLDetailsElement>(null);const savingRef=useRef(false);
 const [open,setOpen]=useState(false),[timeOpen,setTimeOpen]=useState(false),[value,setValue]=useState(caption),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const clock=useLocalTime(eatenAt??'');
 const dismiss=()=>{if(menu.current){menu.current.open=false;menu.current.querySelector('summary')?.focus({preventScroll:true});}};
 const edit=()=>{dismiss();setValue(caption);setError('');setOpen(true);};
 const save=async()=>{if(savingRef.current)return;savingRef.current=true;setSaving(true);setError('');window.dispatchEvent(new CustomEvent('post-caption',{detail:{id:postId,caption:value}}));setOpen(false);try{await updateCaption(postId,value);router.refresh();}catch(e){const message=e instanceof CaptureFailureError?apiError({message_code:e.failure.code,values:e.failure.values},'captionSaveFailed'):t('captionSaveFailed');setError(message);window.dispatchEvent(new CustomEvent('post-caption',{detail:{id:postId,caption,error:message}}));setOpen(true);}finally{savingRef.current=false;setSaving(false);}};
 const options:PostMenuRow[]=[...rows.filter(row=>!row.muted),{label:t('editCaption'),onSelect:edit},...(eatenAt?[{label:t('editTime'),detail:clock,onSelect:()=>setTimeOpen(true)}]:[]),...(gtin?[{label:t('correctProduct'),onSelect:()=>window.dispatchEvent(new CustomEvent('correct-product',{detail:{postId,gtin}}))}]:[]),...rows.filter(row=>row.muted)];
 return <>
  <details onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();dismiss();menu.current?.querySelector('summary')?.focus();}}} ref={menu} className="relative shrink-0">
   <summary aria-label={t('mealMenu')} className="flex min-h-tap min-w-tap cursor-pointer list-none items-center justify-center text-[18px] tracking-[1px]">···</summary>
   <div className="absolute right-0 z-30 w-[230px] rounded-card border border-hairline bg-surface p-[6px]" style={{boxShadow:'var(--color-shadow-pill)'}}>
    {visibility&&<>
     <MealVisibilityControl postId={postId} visibility={visibility} menu={{onOpening:dismiss,className:menuRow}}/>
     <PrivateMealLink key={postId+':'+(groupId??'')} postId={postId} groupId={groupId} onOpening={dismiss} className={menuRow}/>
    </>}
    <MenuOptions rows={options} onDismiss={dismiss}/>
   </div>
  </details>
  <Sheet open={open} onClose={()=>{if(!savingRef.current)setOpen(false);}} label={t('editCaption')}>
   <h2 className="text-sheet-head">{t('editCaption')}</h2>
   <label htmlFor={`caption-${postId}`} className="text-meta text-muted">{t('caption')}</label>
   <textarea id={`caption-${postId}`} autoFocus maxLength={MAX_CAPTION_LENGTH} disabled={saving} value={value} onChange={event=>setValue(event.target.value)} className="min-h-24 rounded-field bg-field p-tooltip-x text-body"/>
   {error&&<p role="alert" className="text-meta text-muted">{error}</p>}
   <button type="button" disabled={saving||value===caption} onClick={()=>{void save();}} className="min-h-field-h rounded-field bg-text px-screen-x text-body text-surface disabled:opacity-50">{saving?t('saving'):t('save')}</button>
  </Sheet>
  {eatenAt&&<Sheet open={timeOpen} onClose={()=>setTimeOpen(false)} label={t('editTime')}><h2 className="text-sheet-head">{t('editTime')}</h2><EatenAtEditor key={`${postId}:${eatenAt}`} postId={postId} eatenAt={eatenAt}/></Sheet>}
 </>;
}

function MenuOptions({rows,onDismiss}:{rows:PostMenuRow[];onDismiss:()=>void}){return <>{rows.map((row,index)=><button key={`${row.label}-${index}`} type="button" disabled={row.disabled} onClick={()=>{if(row.disabled)return;onDismiss();(row.onSelect??row.onClick)?.();}} className={`${menuRow} ${row.disabled?'text-faint':row.muted?'text-muted':''}`}><span>{row.label}</span>{row.detail&&<span className="text-meta text-muted">{row.detail}</span>}</button>)}</>;}
