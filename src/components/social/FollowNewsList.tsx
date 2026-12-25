'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {FollowTime} from './FollowTime';
import FollowRequest,{followPrimary,sendFollow} from './FollowRequest';
import {followOffer,type FollowNews} from '@/lib/social/follow-news';
function Finished({row,viewer}:{row:FollowNews;viewer:string}){
 const t=useTranslations('follow'),router=useRouter(),{handle}=row,[mutual,setMutual]=useState(row.other_way==='back'),[asks,setAsks]=useState(false),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const mine=row.kind==='approved',offer=followOffer(row);
 const follow=async()=>{if(busy)return;setBusy(true);setFailed(false);try{if(await sendFollow(viewer,{action:'follow_back',handle})==='accepted')setMutual(true);else setAsks(true);router.refresh();}catch{setFailed(true);}finally{setBusy(false);}};
 const title=mine?(mutual?t('newsMutual',{handle}):t('newsFollows',{handle})):mutual?t('mutual'):t('newsApproved',{handle});
 const detail=mine?(mutual?t('mutualBody',{handle}):null):mutual?t('newsApprovedBack',{handle}):t('newsYouFollow',{handle});
 return <li className="p-3.5"><div className="flex items-start gap-3"><Link href={'/people/'+encodeURIComponent(handle)} tabIndex={-1} aria-hidden="true"><Avatar handle={handle} publicUrl={row.avatar_url} sizePx={48}/></Link><div className="min-w-0 flex-1 wrap-anywhere"><p className="text-[15px] leading-[1.4]"><Link href={'/people/'+encodeURIComponent(handle)} data-i18n-stored="handle">{title}</Link></p>{detail&&<p className="text-[13px] leading-[1.45] text-muted">{detail}</p>}</div><FollowTime value={row.happened_at}/></div>
  {failed&&<p role="alert" className="pl-[60px] pt-2 text-[13px] text-muted">{t('followFailed')}</p>}
  {mine&&!mutual&&!asks&&row.other_way===null&&offer==='at_once'&&<button type="button" disabled={busy} onClick={()=>void follow()} aria-label={t('followBackName',{handle})} className={followPrimary+' ml-[60px] mt-2.5 px-[22px]'}>{t('followBackNow')}</button>}</li>;
}
/** Everything about follows in Notifications: waiting first, then what was answered. An answered row keeps its place until the page is left. */
export default function FollowNewsList({rows,viewer}:{rows:FollowNews[];viewer:string}){
 const t=useTranslations('follow'),[kept,setKept]=useState<FollowNews[]>([]);
 const waiting=[...kept,...rows.filter(row=>row.kind==='asked'&&!kept.some(old=>old.handle===row.handle))].sort((a,b)=>b.happened_at.localeCompare(a.happened_at));
 const finished=rows.filter(row=>row.kind==='answered'||row.kind==='approved'&&!kept.some(old=>old.handle===row.handle));
 if(!waiting.length&&!finished.length)return null;
 return <section aria-labelledby="follow-news" className="px-screen-x pb-3"><h2 id="follow-news" className="pb-2 pt-3 text-[13px] font-bold text-muted">{t('new')}</h2><div className="flex flex-col gap-1.5">{waiting.map(row=><FollowRequest key={row.handle} request={row} viewer={viewer} onAnswered={()=>setKept(old=>old.some(one=>one.handle===row.handle)?old:[...old,row])}/>)}</div>{finished.length>0&&<ul className="flex flex-col gap-1.5 pt-1.5">{finished.map(row=><Finished key={row.kind+row.handle} row={row} viewer={viewer}/>)}</ul>}</section>;
}
