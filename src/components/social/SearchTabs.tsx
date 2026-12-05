'use client';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
export default function SearchTabs({tab,query=''}:{tab:'meals'|'people';query?:string}){
 const t=useTranslations('social');return <nav aria-label={t('findPeople')} className="mx-screen-x mb-3 flex gap-0.5 rounded-[13px] bg-card p-[3px]">{(['meals','people']as const).map(key=><Link key={key} href={'/search?tab='+key+(query?'&q='+encodeURIComponent(query):'')} aria-current={tab===key?'page':undefined} className={'flex h-9 flex-1 items-center justify-center rounded-[10px] text-[14px] font-semibold '+(tab===key?'bg-white text-text shadow-sm':'text-muted')}>{t(key)}</Link>)}</nav>;
}
