'use client';
import {APP_NAME} from '@/lib/brand';
import {useTranslations} from 'next-intl';
import Link from '@/components/DeferredPrefetchLink';
import {usePathname,useRouter} from 'next/navigation';
import {useEffect,useState} from 'react';
import SavedMealsButton from '@/components/SavedMealsButton';
import ShortcutsDialog from '@/components/ShortcutsDialog';
import {useDesktop} from '@/lib/ui/use-desktop';
import {useProfileIdentity} from '@/components/PostHandle';
import Avatar from '@/components/Avatar';
import {isActiveNav,resetActiveNavigation} from '@/lib/ui/navigation-scroll';
import {Icon,type IconName} from '@/components/ui/Icon';
export default function Sidebar(){
 const t=useTranslations('shortcuts'),nav=useTranslations('navigation'),search=useTranslations('search');
 const path=usePathname(),router=useRouter(),desktop=useDesktop();
 const [shortcuts,setShortcuts]=useState(false);
 const newPost=(returnFocus=document.activeElement)=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',desktop:true,returnFocus}}));
 useEffect(()=>{
  const key=(event:KeyboardEvent)=>{
   if(!matchMedia('(min-width:1024px)').matches||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||(event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],dialog')||document.querySelector('dialog[open],[role="dialog"]:not(dialog)'))return;
   if(event.key.toLowerCase()==='n'){event.preventDefault();newPost();}
   if(event.key.toLowerCase()==='d'){event.preventDefault();router.push('/days');}
   if(event.key==='?'){event.preventDefault();setShortcuts(true);}
   if(event.key==='/'){event.preventDefault();const input=Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label]')).find(input=>input.getAttribute('aria-label')===search('meals'));if(input)input.focus();else router.push('/search?focus=1');}
  };window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[router,search]);
 const entries:{label:string;href:string;icon:IconName;key?:string}[]=[{label:nav('home'),href:'/',icon:'home'},{label:nav('discover'),href:'/discover',icon:'compass'},{label:nav('days'),href:'/days',icon:'days',key:'D'}];
 return <aside className="hidden desktop:fixed desktop:inset-y-0 desktop:left-0 desktop:z-30 desktop:flex desktop:w-[240px] desktop:flex-col desktop:gap-6 desktop:border-r desktop:border-hairline desktop:bg-surface desktop:px-4 desktop:pt-7 desktop:pb-5">
  <div className="relative flex h-7 items-center justify-between pl-3"><Link href="/" className="text-[20px] font-semibold tracking-[-.3px]">{APP_NAME}</Link><span className="absolute -right-2 -top-2"><SavedMealsButton/></span></div>
  <button onClick={event=>newPost(event.currentTarget)} className="flex h-11 items-center gap-[10px] rounded-field bg-text px-3 text-[15px] font-semibold text-surface"><Icon name="plus" size={20}/><span className="flex-1 text-left">{nav('newPost')}</span><kbd className="rounded-chip bg-white/15 px-[6px] text-[11px] leading-[22px]">N</kbd></button>
  <nav aria-label={t('mainNavigation')} className="flex flex-col gap-[2px]">{entries.map(entry=>{const active=isActiveNav(entry.href,path);return <Link prefetchOnPress prefetchOnIdle={entry.href==='/discover'} key={entry.href} href={entry.href} onClick={event=>{
   if(path===entry.href&&!event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();resetActiveNavigation(entry.href);}
  }} aria-current={active?'page':undefined} className={`flex h-11 items-center gap-[14px] rounded-field px-3 text-[15px] ${active?'bg-hairline font-semibold text-text':'text-muted'}`}><Icon name={entry.icon} active={active}/><span className="flex-1">{entry.label}</span><span className="text-[12px] text-faint">{entry.key}</span></Link>;})}<SidebarProfile path={path} desktop={desktop}/></nav>
  <div id="desktop-upload-slot"/>
  <div className="mt-auto flex flex-col gap-3"><button onClick={()=>setShortcuts(true)} className="flex items-center gap-[10px] px-3 text-[12px] text-muted"><kbd className="rounded-chip border border-line bg-white px-[6px] text-[11px] leading-[22px] text-text">?</kbd>{t('keyboardShortcuts')}</button></div>
  <ShortcutsDialog open={shortcuts} onClose={()=>setShortcuts(false)}/>
 </aside>;
}

function SidebarProfile({path,desktop}:{path:string|null;desktop:boolean}){
 const nav=useTranslations('navigation');
 const active=isActiveNav('/profile',path);
 return <Link prefetchOnPress href="/profile" aria-current={active?'page':undefined} onClick={event=>{
  if(path==='/profile'&&!event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();resetActiveNavigation('/profile');}
 }} className={`flex h-11 items-center gap-[14px] rounded-field px-3 text-[15px] ${active?'bg-hairline font-semibold text-text':'text-muted'}`}>
  {desktop?<DesktopProfileIcon active={active}/>:<Icon name="profile" active={active}/>}
  <span>{nav('profile')}</span>
 </Link>;
}

function DesktopProfileIcon({active}:{active:boolean}){
 const {handle,userId,avatarMediaId}=useProfileIdentity();
 return avatarMediaId&&handle?<Avatar handle={handle} userId={userId} mediaId={avatarMediaId} sizePx={24} textClassName="text-avatar-sm"/>:<Icon name="profile" active={active}/>;
}
