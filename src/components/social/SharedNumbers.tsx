'use client';
import {useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {hasNumbers,type SharedNumbers} from '@/lib/social/shared-numbers';

/** Round 112: the numbers of someone else's meal keep one height, so nothing moves when they arrive.
 * On a phone the finished line takes two rows, so two rows are kept from the start. When the wait ends without
 * numbers the box closes. Who draws the numbers also says that they are being worked out again, beside them. */
export function SharedNumbersBox({numbers,tall=false,children}:{numbers:SharedNumbers;tall?:boolean;children:ReactNode}){
 const t=useTranslations('social'),[first]=useState(numbers);
 const box='flex flex-col justify-center '+(tall?'min-h-16':'text-detail leading-[1.4] min-h-[42px]');
 if(numbers==='none')return first==='coming'?<div key="closing" aria-hidden="true" data-shared-numbers="none" className="-mt-1 grid grid-rows-[0fr] transition-[grid-template-rows,margin] duration-200 starting:mt-0 starting:grid-rows-[1fr] motion-reduce:transition-none"><div className="overflow-hidden"><div className={box}/></div></div>:null;
 if(!hasNumbers({numbers}))return <div role="status" data-shared-numbers={numbers} className={box+' gap-1.5'}>
  <p className="text-detail text-muted">{t('numbersComing')}</p><WaitingBar/>
 </div>;
 // Its own key: a box that was already there would not fade in.
 return <div key="numbers" data-shared-numbers={numbers} className={box+(first==='coming'?' transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none':'')}>
  {children??(numbers==='updating'&&<p className="text-label text-muted">{t('numbersUpdating')}</p>)}
 </div>;
}
/** The quiet line under the words while numbers are on their way. */
export const WaitingBar=()=><span aria-hidden="true" data-waiting-bar className="block h-0.5 w-24 rounded-full bg-line"/>;
/** The words of a meal with no photo to show, as high as a photo. */
export const CaptionTile=({caption}:{caption:string})=><div data-caption-tile className="flex aspect-square w-full items-center justify-center overflow-hidden bg-card p-8">
 <p data-i18n-stored="caption" className="line-clamp-6 whitespace-pre-wrap text-center text-[22px] leading-[1.35] [overflow-wrap:anywhere]">{caption}</p></div>;
/** A photo that is still being checked: its place, and that it is on its way. */
export const PhotoPlace=({label}:{label:string})=><div data-pending-photo className="flex aspect-square w-full flex-col items-center justify-center gap-[10px] bg-card">
 <span aria-hidden="true" className="size-6 animate-spin rounded-full border-[3px] border-line border-t-text motion-reduce:animate-none"/><p className="text-detail text-muted">{label}</p></div>;
export function PendingPhoto(){const t=useTranslations('social');return <PhotoPlace label={t('photoComing')}/>;}
