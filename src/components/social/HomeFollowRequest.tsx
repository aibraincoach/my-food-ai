'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import FollowRequest from './FollowRequest';
import type {FollowNews} from '@/lib/social/follow-news';
const gone=(handle:string):FollowNews=>({kind:'asked',handle,avatar_url:null,display_name:null,meals:null,joined:null,happened_at:'',other_way:null,follow_back:null});
/** The newest request on Home, or the one a phone notification was about. Once answered it stays, with its result, though the next read no longer holds it. */
export default function HomeFollowRequest({requests,viewer,asked=null,withdrawn=null}:{requests:FollowNews[];viewer:string;asked?:string|null;withdrawn?:string|null}){
 const t=useTranslations('follow'),[kept,setKept]=useState<FollowNews|null>(()=>withdrawn?gone(withdrawn):null),[first]=useState(asked),shown=kept??requests.find(row=>row.handle===first)??requests[0];
 // The notification's address is used once: a reload later must not repeat an old answer.
 useEffect(()=>{const url=new URL(location.href);if(!url.searchParams.has('asked'))return;url.searchParams.delete('asked');url.searchParams.delete('for');history.replaceState(history.state,'',url.pathname+url.search+url.hash);},[]);
 if(!shown)return null;
 const more=requests.filter(row=>row.handle!==shown.handle).length;
 return <div className="flex flex-col gap-3 px-screen-x py-3"><FollowRequest key={shown.handle} request={shown} viewer={viewer} withdrawn={kept!==null&&kept.happened_at===''} large onAnswered={()=>setKept(shown)}/>{more>0&&<Link href="/notifications" className="mx-auto flex h-9 items-center text-[13px] font-bold underline underline-offset-[3px]">{t('moreRequests',{count:more})}</Link>}</div>;
}
