'use client';
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import type {PostDetailSecondaryData} from '@/lib/posts/items';
type Stream={token:string;data:PostDetailSecondaryData|null;publish:(token:string,data:PostDetailSecondaryData)=>void};
const Context=createContext<Stream|null>(null);
export function DetailSecondaryProvider({token,children}:{token:string;children:ReactNode}){
 const [resolved,setResolved]=useState<{token:string;data:PostDetailSecondaryData}|null>(null);
 const publish=useCallback((token:string,data:PostDetailSecondaryData)=>setResolved({token,data}),[]);
 const data=resolved?.token===token?resolved.data:null;
 return <Context.Provider value={{token,data,publish}}>{children}{data&&<span hidden data-post-detail-secondary-ready/>}</Context.Provider>;
}
export const useDetailSecondary=()=>useContext(Context);
// The one server Suspense stream publishes its result to the already-mounted detail.
// Pairing with the SSR token prevents a prior refresh's result replacing the current one.
export function DetailSecondaryValue({token,data}:{token:string;data:PostDetailSecondaryData}){
 const stream=useContext(Context),publish=stream?.publish;
 useEffect(()=>{publish?.(token,data);},[publish,token,data]);
 return null;
}
export function DetailSecondaryStatus(){
 const stream=useContext(Context),t=useTranslations('post');
 return stream&&!stream.data?<p role="status" className="px-inset py-1 text-meta text-muted">{t('loadingMeal')}</p>:null;
}
export function DetailAttribution({identification}:{identification:{host:string;model:string}|null}){
 const stream=useContext(Context),t=useTranslations('post');
 if(!identification||identification.host!=='baseten'&&!stream?.data)return null;
 return <p className="px-inset text-[12px] text-muted">{identification.host==='baseten'?t('identifiedOpen',{model:identification.model}):stream?.data?.openFallback?t('identifiedFallback'):t('identifiedDefault')}</p>;
}
