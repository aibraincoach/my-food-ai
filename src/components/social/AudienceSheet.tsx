'use client';
import type {ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {Sheet} from '@/components/ui/Sheet';
import {MEAL_VISIBILITIES,type MealVisibility} from '@/lib/social/visibility';
export function AudienceIcon({level,size=24}:{level:MealVisibility;size?:number}){
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">{level==='only_me'?<><rect x="5.5" y="10.5" width="13" height="9" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></>:level==='followers'?<><circle cx="9" cy="9" r="3"/><path d="M3.5 19c.4-3 2.6-4.5 5.5-4.5s5.1 1.5 5.5 4.5"/><circle cx="16.5" cy="9.5" r="2.4"/><path d="M16 14.6c2.4.1 4 1.4 4.5 4"/></>:<><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.6 5.2 3.6 8.5s-1 6.1-3.6 8.5c-2.6-2.4-3.6-5.2-3.6-8.5s1-6.1 3.6-8.5Z"/></>}</svg>;
}
export default function AudienceSheet({open,title,description,value,onSelect,onClose,busy=false,disabled=false,children}:{open:boolean;title:string;description?:string;value:MealVisibility;onSelect:(value:MealVisibility)=>void;onClose:()=>void;busy?:boolean;disabled?:boolean;children?:ReactNode}){
 const t=useTranslations('social');
 return <Sheet open={open} onClose={()=>{if(!busy)onClose();}} label={title} hideClose modal panelStyle={{paddingTop:12,gap:4}}><div className="mb-2"><h2 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.2px]">{title}</h2>{description&&<p className="mt-1 text-[13px] leading-[1.4]">{description}</p>}</div><div role="radiogroup" aria-label={title}>{MEAL_VISIBILITIES.map(level=><button type="button" role="radio" aria-checked={level===value} disabled={busy||disabled} key={level} onClick={()=>onSelect(level)} className="flex min-h-[85px] w-full items-center gap-[14px] border-b border-hairline py-2 text-left disabled:opacity-50"><AudienceIcon level={level}/><span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold leading-5">{t(`levels.${level}`)}</span><span className="text-[13px] leading-[1.35]">{t(`levelDescriptions.${level}`)}</span></span><span aria-hidden="true" className={'size-[22px] shrink-0 rounded-circle '+(level===value?'border-[6px] border-text':'border-[1.5px] border-muted')}/></button>)}</div>{children}</Sheet>;
}
