'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
// #1468: opening the report view is a write (marks the report opened); do it
// after render through the audited POST route, not during a GET render.
export default function OpenReport({reportId}:{reportId:string}){
 const errors=useTranslations('errors');
 const router=useRouter();
 const [failedReportId,setFailedReportId]=useState<string|null>(null);
 const openedId=useRef<string|null>(null);
 const mounted=useRef(false);
 const failed=failedReportId===reportId;
 useEffect(()=>{
  mounted.current=true;
  return ()=>{mounted.current=false;};
 },[]);
 useEffect(()=>{
  if(openedId.current===reportId)return;
  openedId.current=reportId;
  void (async()=>{
   try{
    const response=await fetch('/api/admin/reports/'+encodeURIComponent(reportId)+'/open',{method:'POST'});
    if(!response.ok){if(mounted.current)setFailedReportId(reportId);return;}
    if(mounted.current)router.refresh();
   }catch{if(mounted.current)setFailedReportId(reportId);}
  })();
 },[reportId,router]);
 if(failed)return <p role="alert" className="mb-2 text-detail text-muted">{errors('tryAgain')}</p>;
 return null;
}