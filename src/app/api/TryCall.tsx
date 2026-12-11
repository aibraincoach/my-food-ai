'use client';
import {useEffect,useRef,useState} from 'react';
import {readCallTemplate,runReferenceCall,type ReadCall} from '@/lib/agents/reference-call';
import styles from './Reference.module.css';
import copy from '@/lib/agents/reference.en.json';
export default function TryCall(){
 const[token,setToken]=useState(''),[call,setCall]=useState<ReadCall>('tools/list'),[body,setBody]=useState(readCallTemplate('tools/list')),[answer,setAnswer]=useState(''),[status,setStatus]=useState<number|null>(null),[busy,setBusy]=useState(false),active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 async function run(event:React.FormEvent){event.preventDefault();if(active.current)return;const controller=new AbortController();active.current=controller;setBusy(true);setAnswer('');setStatus(null);
  try{const result=await runReferenceCall(token,body,controller.signal);if(!controller.signal.aborted){setAnswer(result.answer);setStatus(result.status);}}
  catch{if(!controller.signal.aborted)setAnswer(copy.failed);}
  finally{if(active.current===controller){active.current=null;if(!controller.signal.aborted)setBusy(false);}}
 }
 return <form className={styles.form} onSubmit={run} autoComplete="off"><label>{copy.token}<input type="password" value={token} onChange={event=>setToken(event.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="none" disabled={busy}/></label><label>{copy.call}<select value={call} disabled={busy} onChange={event=>{const choice=event.target.value as ReadCall;setCall(choice);setBody(readCallTemplate(choice));}}><option value="tools/list">{copy['tools/list']}</option><option value="list_meals">{copy['list_meals']}</option><option value="get_meal">{copy['get_meal']}</option></select></label><label>{copy.body}<textarea value={body} onChange={event=>setBody(event.target.value)} spellCheck={false} disabled={busy}/></label><button type="submit" disabled={busy||!token}>{copy.run}</button><p>{copy.answer}{status!==null?copy.http+status:''}</p><pre aria-live="polite">{answer}</pre></form>;
}
