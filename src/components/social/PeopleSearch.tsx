'use client';
import ExampleMark from './ExampleMark';
import {useCallback,useRef,useState,useEffect} from 'react';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import UndoToast from '@/components/UndoToast';
import {ActionButton} from '@/components/ui/ActionButton';
import {Icon} from '@/components/ui/Icon';
import Avatar from '@/components/Avatar';
import {DISPLAY_NAME_MAX_LENGTH} from '@/lib/social/display-name';
import {followNameKey} from '@/lib/social/follow-name';
import {socialSearchQuery} from '@/lib/social/visibility';
import type {SocialConnection} from './SocialSettings';
import SearchTabs from './SearchTabs';
import {fetchAs} from '@/lib/auth/fetch-as';
import {useDrawnFor} from '@/lib/auth/use-drawn-for';
type Person={display_name:string|null;handle:string;avatar_url:string|null;example:boolean};
export default function PeopleSearch({initialQuery='',ownHandle,connections}:{initialQuery?:string;ownHandle:string;connections:SocialConnection[]}){
 const[ready,setReady]=useState(false);
 useEffect(()=>{let mounted=true;queueMicrotask(()=>{if(mounted)setReady(true);});return()=>{mounted=false;};},[]);
 const t=useTranslations('social'),ts=useTranslations('shortcuts'),router=useRouter(),[query,setQuery]=useState(initialQuery),[people,setPeople]=useState<Person[]>([]),[status,setStatus]=useState<'idle'|'loading'|'empty'|'error'|'saveError'|'invalid'>(()=>initialQuery.trim()?(socialSearchQuery(initialQuery)?'loading':'invalid'):'idle'),[states,setStates]=useState<Record<string,'pending'|'accepted'>>(()=>Object.fromEntries(connections.filter(r=>r.direction==='outgoing').map(r=>[r.handle,r.status]))),[busy,setBusy]=useState<string|null>(null),request=useRef<AbortController|null>(null);
 const followPending=useRef(false);const drawnFor=useDrawnFor();
 const invalidate=useCallback(()=>{request.current?.abort();request.current=null;},[]);
 const search=useCallback((value:string)=>{
  invalidate();setPeople([]);
  const q=socialSearchQuery(value);
  if(q===null){setStatus(value.trim()?'invalid':'idle');return;}
  const abort=new AbortController();request.current=abort;setStatus('loading');
  void fetch('/api/social/person?handle='+encodeURIComponent(q),{signal:abort.signal,cache:'no-store'}).then(async r=>{
   if(!r.ok)throw Error();const data=await r.json();
   if(request.current===abort){setPeople(data.people);setStatus(data.people.length?'idle':'empty');}
  }).catch(()=>{if(request.current===abort&&!abort.signal.aborted)setStatus('error');}).finally(()=>{if(request.current===abort)request.current=null;});
 },[invalidate]);
 useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)search(initialQuery);});return()=>{active=false;invalidate();};},[initialQuery,search,invalidate]);
 return <><form className="px-screen-x pb-2" onSubmit={e=>{e.preventDefault();if(!ready)return;search(query);}}><label className="flex h-tap items-center gap-2 rounded-field bg-field px-3"><Icon name="search" size={20} className="text-muted"/><input disabled={!ready} className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" aria-label={t('findPeople')} placeholder={t('people')} autoCapitalize="none" autoComplete="off" maxLength={DISPLAY_NAME_MAX_LENGTH*2} value={query} onChange={e=>{const value=e.target.value;invalidate();setQuery(value);setPeople([]);setStatus(value.trim()&&!socialSearchQuery(value)?'invalid':'idle');}} aria-describedby={status==='invalid'?'people-search-hint':undefined}/>{query&&<button type="button" disabled={!ready} className="flex size-8 items-center justify-center" aria-label={ts('closeWindowClearSearch')} onClick={()=>{invalidate();setQuery('');setPeople([]);setStatus('idle');}}><Icon name="close" size={18}/></button>}</label></form><SearchTabs tab="people" query={query}/>
 <div className="px-screen-x">{people.map(person=>{const relationship=states[person.handle];return <div key={person.handle} className="flex min-h-[77px] items-center gap-3 border-b border-hairline"><Link href={'/people/'+encodeURIComponent(person.handle)}><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={44}/></Link><Link href={'/people/'+encodeURIComponent(person.handle)} className="min-w-0 flex-1 break-words"><span className="block text-[14px] font-semibold" data-i18n-stored={person.display_name?'display_name':undefined}>{person.display_name??<><span aria-hidden="true">@</span><span data-i18n-stored="handle">{person.handle}</span></>}</span>{person.display_name&&<span className="mt-0.5 block text-[13px] text-muted" ><span aria-hidden="true">@</span><span data-i18n-stored="handle">{person.handle}</span></span>}</Link>{person.example&&<ExampleMark subject="account"/>}{person.handle!==ownHandle&&!person.example&&<ActionButton variant="plain" pending={busy===person.handle} disabled={busy!==null&&busy!==person.handle} busyLabel={t('loading')}
    aria-label={t(followNameKey(relationship),{handle:person.handle})}
    className={'min-h-11 shrink-0 border px-5 text-[14px] font-semibold '+(relationship?'border-line bg-white active:bg-[#EFECE6]':'border-transparent bg-text text-surface active:bg-[#3B3935]')} onClick={async()=>{if(relationship){router.push('/people/'+encodeURIComponent(person.handle));return;}if(followPending.current)return;followPending.current=true;setStatus(old=>old==='saveError'?'idle':old);setBusy(person.handle);try{const r=await fetchAs(drawnFor.current,'/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'request',handle:person.handle})});if(!r.ok)throw Error();const data=await r.json();setStates(old=>({...old,[person.handle]:data.result==='accepted'?'accepted':'pending'}));}catch{setStatus('saveError');}finally{followPending.current=false;setBusy(null);}}}>{relationship==='accepted'?t('following'):relationship==='pending'?t('requested'):t('actions.request')}</ActionButton>}</div>;})}{status==='saveError'?<UndoToast role="alert" placement="social" text={t('followFailed')} ms={6000}/>:status!=='idle'&&<p id={status==='invalid'?'people-search-hint':undefined} role={status==='error'||status==='invalid'?'alert':'status'} className="py-4 text-detail text-muted">{status==='invalid'?t('peopleSearchInvalid',{limit:DISPLAY_NAME_MAX_LENGTH}):t(status==='error'?'loadFailed':status==='empty'?'notFound':'loading')}</p>}</div></>;
}
