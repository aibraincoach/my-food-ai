'use client';
import {SITE_URL} from '@/lib/brand';
import {useState,useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui/Button';
const subscribe=()=>()=>{};
const origin=()=>SITE_URL;
const serverOrigin=()=>'';
export default function ConnectionInstructions({token='<token>',onCopied}:{token?:string;onCopied?:()=>void}){
 const t=useTranslations('agents'),base=useSyncExternalStore(subscribe,origin,serverOrigin);
 const [copied,setCopied]=useState(false),[failed,setFailed]=useState(false);
 const endpoint=base+'/mcp',guide=base+'/agents/guide';
 const line=t('connectionLine',{endpoint,token,guide});
 return <section className="flex min-w-0 flex-col gap-3 rounded-[14px] bg-field p-4">
  <h2 className="text-[15px] font-semibold">{t('connectionHeading')}</h2>
  {base&&<>
   <p className="break-all font-mono text-[13px]">{endpoint}</p>
   <p className="break-all font-mono text-[13px]">{t('connectionHeader',{token})}</p>
   <textarea readOnly rows={5} aria-label={t('connectionInstruction')} value={line} onCopy={()=>{setCopied(true);onCopied?.();}} onFocus={event=>event.currentTarget.select()} className="w-full min-w-0 resize-none bg-transparent font-mono text-[13px] leading-[1.5]"/>
  </>}
  <Button disabled={!base} onClick={async()=>{setCopied(false);setFailed(false);try{await navigator.clipboard.writeText(line);setCopied(true);onCopied?.();}catch{setFailed(true);}}}>{copied?t('copied'):t('copyConnection')}</Button>
  {failed&&<p role="alert" className="text-meta text-muted">{t('connectionCopyFailed')}</p>}
  <a href="/agents/guide" target="_blank" rel="noopener noreferrer" className="flex min-h-tap items-center text-[14px] underline underline-offset-2">{t('guideLink')}</a>
 </section>;
}
