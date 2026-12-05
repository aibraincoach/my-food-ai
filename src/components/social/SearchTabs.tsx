'use client';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
export default function SearchTabs({tab,query=''}:{tab:'meals'|'people';query?:string}){
 const t=useTranslations('social');return <nav aria-label={t('findPeople')} className="mx-screen-x mb-3 flex border-b border-hairline">{(['meals','people']as const).map(key=><Link key={key} href={'/search?tab='+key+(query?'&q='+encodeURIComponent(query):'')} aria-current={tab===key?'page':undefined} className={'flex h-11 flex-1 items-center justify-center border-b-2 text-[14px] font-semibold '+(tab===key?'border-text text-text':'border-transparent text-muted')}>{t(key)}</Link>)}</nav>;
}
