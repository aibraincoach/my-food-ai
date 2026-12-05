'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
type Person={handle:string;avatar_url:string|null};
export default function ConnectionList({people,canRemove}:{people:Person[];canRemove:boolean}){
 const t=useTranslations('social'),router=useRouter(),[removed,setRemoved]=useState<string[]>([]),[confirm,setConfirm]=useState<Person|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 return <><div className="px-screen-x">{people.filter(p=>!removed.includes(p.handle)).map(p=><div key={p.handle} className="flex min-h-[68px] items-center gap-3 border-b border-hairline"><Link href={'/people/'+encodeURIComponent(p.handle)}><Avatar handle={p.handle} publicUrl={p.avatar_url} sizePx={44}/></Link><Link href={'/people/'+encodeURIComponent(p.handle)} className="min-w-0 flex-1 break-words text-[14px] font-semibold" data-i18n-stored="handle">{p.handle}</Link>{canRemove&&<button type="button" className="h-8 rounded-field border border-line bg-white px-4 text-[12px] font-semibold" onClick={()=>{setError(false);setConfirm(p);}}>{t('removeFollower')}</button>}</div>)}</div><Sheet open={confirm!==null} onClose={()=>{if(!busy)setConfirm(null);}} label={t('removeFollowerTitle',{handle:confirm?.handle??''})} hideClose modal panelStyle={{paddingTop:12,paddingBottom:34}}><h2 className="text-sheet-head">{t('removeFollowerTitle',{handle:confirm?.handle??''})}</h2><p className="mb-3 text-detail">{t('removeFollowerBody')}</p>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}<Button variant="secondary" className="text-accent-deep" disabled={busy} onClick={async()=>{if(!confirm)return;setBusy(true);try{const r=await fetch('/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove',handle:confirm.handle})});if(!r.ok)throw Error();setRemoved(old=>[...old,confirm.handle]);setConfirm(null);router.refresh();}catch{setError(true);}finally{setBusy(false);}}}>{t('actions.remove')}</Button><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>{t('cancel')}</Button></Sheet></>;
}
