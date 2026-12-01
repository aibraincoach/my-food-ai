'use client';
import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import type {PostDetailSecondaryData} from '@/lib/posts/items';
type Stream={data:PostDetailSecondaryData|null;publish:(token:string,data:PostDetailSecondaryData)=>void};
const Context=createContext<Stream|null>(null);
export function DetailSecondaryProvider({token,children}:{token:string;children:ReactNode}){
 const [resolved,setResolved]=useState<{token:string;data:PostDetailSecondaryData}|null>(null);
 const data=resolved?.data??null;
 const current=useRef(token);
 useLayoutEffect(()=>{current.current=token;},[token]);
 const publish=useCallback((token:string,data:PostDetailSecondaryData)=>{
  if(current.current===token)setResolved({token,data});
 },[]);
 // Keep the last same-post result during refresh, preserving editor/composer state.
 // PostDetail keys this provider by post id, so navigation starts empty.
 return <Context.Provider value={{data,publish}}>{children}{data&&<span hidden data-post-detail-secondary-ready={resolved?.token}/>}</Context.Provider>;

}
export const useDetailSecondary=()=>useContext(Context);
// The one server Suspense stream publishes its result to the already-mounted detail.
// Only the current SSR token may publish; late results never replace a newer snapshot.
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
