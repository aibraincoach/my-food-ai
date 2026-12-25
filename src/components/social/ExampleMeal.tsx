'use client';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
import type {SharedCard} from '@/lib/social/read';
import PublicMealPreview from './PublicMealPreview';
import SharedFoods from './SharedFoods';
export default function ExampleMeal({card,getStarted,signedIn}:{card:SharedCard;getStarted:string;signedIn:boolean}){
 const t=useTranslations('social');
 return <main className="pb-[calc(88px+env(safe-area-inset-bottom))]"><header className="flex min-h-top-safe items-center px-screen-x"><Link href={signedIn?'/':'/welcome'} aria-label={t('feedTitle')} className="flex min-h-tap min-w-tap items-center"><Icon name="back"/></Link></header><PublicMealPreview card={card} detail/><div className="px-screen-x"><p className="mb-4 rounded-field bg-field p-3 text-[13px]">{t('exampleNote',{handle:card.handle})}</p><h2 className="text-[13px] text-muted">{t('photoCredit')}</h2>{card.photos.map((photo,index)=><p key={index} className="mb-4 text-[13px]">{photo.credit?.author}<span aria-hidden="true"> · </span><a href={photo.credit?.licence_url} rel="license noreferrer" className="underline">{photo.credit?.licence}</a><span aria-hidden="true"> · </span><a href={photo.credit?.source_url} rel="noreferrer" className="underline">{t('sourceLink')}</a></p>)}<SharedFoods items={card.items}/></div>{!signedIn&&<div className="fixed inset-x-0 bottom-[calc(27px+env(safe-area-inset-bottom))] mx-auto max-w-phone bg-transparent px-screen-x desktop:max-w-[640px]"><Link href="/first-meal" className="flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-text font-semibold text-surface"><Icon name="camera" size={18}/>{getStarted}</Link></div>}</main>;
}
