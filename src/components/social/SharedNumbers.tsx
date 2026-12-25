'use client';
import {useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {hasNumbers,type SharedNumbers} from '@/lib/social/shared-numbers';

/** Round 112: the numbers of someone else's meal keep one height, so nothing moves when they arrive.
 * On a phone the finished line takes two rows, so two rows are kept from the start. */
export function SharedNumbersBox({numbers,tall=false,children}:{numbers:SharedNumbers;tall?:boolean;children:ReactNode}){
 const t=useTranslations('social'),[first]=useState(numbers);
 if(numbers==='none')return null;
 const box='flex flex-col justify-center '+(tall?'min-h-16':'text-detail leading-[1.4] min-h-[42px]');
 if(!hasNumbers({numbers}))return <div role="status" data-shared-numbers={numbers} className={box+' gap-1.5'}>
  <p className="text-detail text-muted">{t('numbersComing')}</p><span aria-hidden="true" className="h-0.5 w-24 rounded-full bg-line"/>
 </div>;
 return <div data-shared-numbers={numbers} className={box+(first==='coming'?' transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none':'')}>
  {children}{numbers==='updating'&&<p className="text-label text-muted">{t('numbersUpdating')}</p>}
 </div>;
}
/** The words of a meal with no photo to show, as high as a photo. */
export const CaptionTile=({caption}:{caption:string})=><div data-caption-tile className="flex aspect-square w-full items-center justify-center overflow-hidden bg-card p-8">
 <p data-i18n-stored="caption" className="line-clamp-6 whitespace-pre-wrap text-center text-[22px] leading-[1.35] [overflow-wrap:anywhere]">{caption}</p></div>;
/** A photo that is still being checked: its place, and nothing about it. */
export function PendingPhoto(){const t=useTranslations('social');return <div role="img" aria-label={t('photoComing')} data-pending-photo className="aspect-square w-full bg-card"/>;}
