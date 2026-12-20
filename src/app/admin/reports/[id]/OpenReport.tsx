'use client';
import {useEffect} from 'react';
// #1468: opening the report view is a write (marks the report opened); do it
// after render through the audited POST route, not during a GET render.
export default function OpenReport({reportId}:{reportId:string}){
 useEffect(()=>{void fetch('/api/admin/reports/'+encodeURIComponent(reportId)+'/open',{method:'POST'}).catch(()=>{});},[reportId]);
 return null;
}
