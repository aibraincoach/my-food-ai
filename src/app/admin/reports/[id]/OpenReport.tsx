'use client';
import {useEffect} from 'react';
import {useRouter} from 'next/navigation';
// #1468: opening the report view is a write (marks the report opened); do it
// after render through the audited POST route, not during a GET render.
export default function OpenReport({reportId}:{reportId:string}){
 const router=useRouter();
 useEffect(()=>{
  let cancelled=false;
  void (async()=>{
   try{
    const response=await fetch('/api/admin/reports/'+encodeURIComponent(reportId)+'/open',{method:'POST'});
    if(!response.ok){console.error('Report could not be marked opened.');return;}
    if(!cancelled)router.refresh();
   }catch{console.error('Report could not be marked opened.');}
  })();
  return ()=>{cancelled=true;};
 },[reportId,router]);
 return null;
}
