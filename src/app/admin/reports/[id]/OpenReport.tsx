'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
// #1468: opening the report view is a write (marks the report opened); do it
// after render through the audited POST route, not during a GET render.
export default function OpenReport({reportId}:{reportId:string}){
 const errors=useTranslations('errors');
 const router=useRouter();
 const [failed,setFailed]=useState(false);
 const opened=useRef(false);
 useEffect(()=>{
  if(opened.current)return;
  opened.current=true;
  let cancelled=false;
  void (async()=>{
   try{
    const response=await fetch('/api/admin/reports/'+encodeURIComponent(reportId)+'/open',{method:'POST'});
    if(!response.ok){if(!cancelled)setFailed(true);return;}
    if(!cancelled)router.refresh();
   }catch{if(!cancelled)setFailed(true);}
  })();
  return ()=>{cancelled=true;};
 },[reportId,router]);
 if(failed)return <p role="alert" className="mb-2 text-detail text-muted">{errors('tryAgain')}</p>;
 return null;
}