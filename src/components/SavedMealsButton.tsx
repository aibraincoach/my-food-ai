'use client';
import {useTranslations} from 'next-intl';
import {Icon} from './ui/Icon';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {isSavedManagerCurrent,savedManagerServerSnapshot,savedManagerSnapshot,subscribeSavedManager} from '@/lib/posts/saved-readiness';
export default function SavedMealsButton(){
 const t=useTranslations('postMenu');
 const [attached,setAttached]=useState(false),live=useRef(false);
 const manager=useSyncExternalStore(subscribeSavedManager,savedManagerSnapshot,savedManagerServerSnapshot);
 // The one mount update keeps this opener disabled until its own client effect attaches.
 // eslint-disable-next-line react-hooks/set-state-in-effect
 useEffect(()=>{live.current=true;setAttached(true);return()=>{live.current=false;};},[]);
 return <button disabled={!attached||manager===null} className="flex min-h-tap min-w-tap items-center justify-center" aria-label={t('savedMeals')} onClick={()=>{if(live.current&&isSavedManagerCurrent(manager))window.dispatchEvent(new CustomEvent('open-saved'));}}><Icon name="bookmark"/></button>;
}
