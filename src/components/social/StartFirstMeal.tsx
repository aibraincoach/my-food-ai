'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import HCaptcha from '@/components/HCaptcha';
import {Icon} from '@/components/ui/Icon';
import {createClient} from '@/lib/supabase/client';
import {startAnonymousMeal,AnonymousStartFailure} from '@/lib/auth/anonymous-start';

/** Browser admission preserves Supabase's visitor-IP and CAPTCHA protections. */
export default function StartFirstMeal({label}:{label:string}){
 const router=useRouter(),t=useTranslations('auth');
 const [pending,setPending]=useState(false),[error,setError]=useState<string|null>(null);
 async function start(form:FormData){
  if(pending)return;
  setPending(true);setError(null);
  try{
   const destination=await startAnonymousMeal(createClient().auth,
    String(form.get('h-captcha-response')??''),Boolean(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY));
   router.push(destination);router.refresh();
  }catch(failure){
   setError(t(failure instanceof AnonymousStartFailure?failure.key:'guestStartFailure'));
   setPending(false);
  }
 }
 return <form action={start}>
  <HCaptcha showNotice={false}/>
  <button type="submit" disabled={pending} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-field bg-text font-semibold text-surface disabled:opacity-60"><Icon name="camera" size={18}/>{label}</button>
  {error?<p role="alert" className="mt-2 text-detail text-danger">{error}</p>:null}
 </form>;
}
