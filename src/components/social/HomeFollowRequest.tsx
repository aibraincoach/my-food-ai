'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import FollowRequest from './FollowRequest';
import type {FollowNews} from '@/lib/social/follow-news';
/** The newest request on Home. Once answered it stays, with its result, though the next read no longer holds it. */
export default function HomeFollowRequest({requests,viewer}:{requests:FollowNews[];viewer:string}){
 const t=useTranslations('follow'),[kept,setKept]=useState<FollowNews|null>(null),shown=kept??requests[0];
 if(!shown)return null;
 const more=requests.filter(row=>row.handle!==shown.handle).length;
 return <div className="flex flex-col gap-3 px-screen-x py-3"><FollowRequest key={shown.handle} request={shown} viewer={viewer} large onAnswered={()=>setKept(shown)}/>{more>0&&<Link href="/notifications" className="mx-auto flex h-9 items-center text-[13px] font-bold underline underline-offset-[3px]">{t('moreRequests',{count:more})}</Link>}</div>;
}
