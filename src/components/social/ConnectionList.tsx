'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import {fetchAs} from '@/lib/auth/fetch-as';
import {sendFollow} from './FollowRequest';
type Person={handle:string;avatar_url:string|null;display_name?:string|null;my_follow?:'accepted'|'pending'|null;follow_back?:'at_once'|'request'|null};
/** On my own followers list: follow back at once where that is possible, otherwise the ordinary request. */
function FollowBackPill({person,viewer}:{person:Person;viewer:string}){
 const t=useTranslations('follow'),s=useTranslations('social'),router=useRouter(),[state,setState]=useState(person.my_follow??null),[asks,setAsks]=useState(person.follow_back!=='at_once'),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const act=async()=>{if(busy)return;setBusy(true);setFailed(false);try{const result=await sendFollow(viewer,{action:asks?'request':'follow_back',handle:person.handle});if(result==='accepted'||result==='pending'){setState(result);router.refresh();}else if(asks)setFailed(true);else setAsks(true);}catch{setFailed(true);}finally{setBusy(false);}};
 const pill='flex h-11 items-center justify-center rounded-[22px] px-[18px] text-[14px] font-semibold ';
 return <span className="shrink-0 text-right">{state?<span className={pill+'border border-line bg-white'}>{s(state==='accepted'?'following':'requested')}</span>:<button type="button" disabled={busy} onClick={()=>void act()} aria-label={asks?s('followName.follow',{handle:person.handle}):t('followBackName',{handle:person.handle})} className={pill+'bg-text text-surface disabled:opacity-45'}>{asks?s('actions.request'):t('followBackNow')}</button>}{failed&&<span role="alert" className="block max-w-[180px] pt-1 text-[12px] text-muted">{t('followFailed')}</span>}</span>;
}
export default function ConnectionList({people,own,viewer}:{people:Person[];own:boolean;viewer:string}){
 const t=useTranslations('social'),router=useRouter(),[removed,setRemoved]=useState<string[]>([]),[confirm,setConfirm]=useState<Person|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 return <><div className="px-screen-x">{people.filter(p=>!removed.includes(p.handle)).map(p=><div key={p.handle} className="flex min-h-[77px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline py-2.5"><Link href={'/people/'+encodeURIComponent(p.handle)}><Avatar handle={p.handle} publicUrl={p.avatar_url} sizePx={44}/></Link><Link href={'/people/'+encodeURIComponent(p.handle)} className="min-w-[96px] flex-1 wrap-anywhere text-[15px] font-semibold"><span data-i18n-stored="handle">@{p.handle}</span>{p.display_name&&<span data-i18n-stored="name" className="block text-[13px] font-normal text-muted">{p.display_name}</span>}</Link>{own&&<div className="ml-auto flex items-center gap-2"><FollowBackPill person={p} viewer={viewer}/><Button size="compact" variant="secondary" onClick={()=>{setError(false);setConfirm(p);}}>{t('removeFollower')}</Button></div>}</div>)}</div><Sheet open={confirm!==null} onClose={()=>{if(!busy)setConfirm(null);}} label={t('removeFollowerTitle',{handle:confirm?.handle??''})} hideClose modal panelStyle={{paddingTop:12,paddingBottom:34}}><h2 className="text-sheet-head">{t('removeFollowerTitle',{handle:confirm?.handle??''})}</h2><p className="mb-3 text-detail">{t('removeFollowerBody')}</p>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}<Button variant="destructive" disabled={busy} onClick={async()=>{if(!confirm)return;setBusy(true);try{const r=await fetchAs(viewer,'/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove',handle:confirm.handle})});if(!r.ok)throw Error();setRemoved(old=>[...old,confirm.handle]);setConfirm(null);router.refresh();}catch{setError(true);}finally{setBusy(false);}}}>{t('actions.remove')}</Button><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>{t('cancel')}</Button></Sheet></>;
}
