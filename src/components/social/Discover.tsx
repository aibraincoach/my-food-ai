'use client';
import {numbersOf} from '@/lib/social/shared-numbers';
import {SharedNumbersBox} from './SharedNumbers';
import {useSharedCard} from './use-shared-card';
import UndoToast from '@/components/UndoToast';
import {ActionButton} from '@/components/ui/ActionButton';

import Link from 'next/link';
import {useCallback, useEffect, useState, type ReactNode} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {LocalTime} from '@/components/LocalTime';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {useDesktop} from '@/lib/ui/use-desktop';
import {withSharedReturn} from '@/lib/auth/shared-return';
import {abortSignals} from '@/lib/cancellation';
import {sumNutrition, formatTotalEnergy} from '@/lib/nutrition/totals';
import {followNameKey} from '@/lib/social/follow-name';
import {useDiscoverFollow,type FollowRequest} from './use-discover-follow';
import type {DiscoverMeal, DiscoverPage, DiscoverPerson} from '@/lib/social/discover';
import type {Locale} from '@/i18n/locales';
import MealReactions from './MealReactions';
import DiscoverMap from '@/components/map/DiscoverMap';

type Tab = 'meals' | 'people';
type FollowState = DiscoverMeal['follow_state'] | DiscoverPerson['follow_state'];
type FollowActions = {signedIn:boolean;onFollow:(handle:string)=>void;followRequest?:FollowRequest};
type PageState<T> = DiscoverPage<T> & {loading: boolean; failed: boolean; loaded: boolean};

function useDiscoverPage<T>(tab: Tab, enabled: boolean, identify: (item: T) => string) {
  const [state,setState] = useState<PageState<T>>({items:[],next:null,loading:false,failed:false,loaded:false});
  const [reload,setReload] = useState(0);
  const [cursor,setCursor] = useState<string|null>(null);
  useEffect(()=>{
    if (!enabled) return;
    const controller = new AbortController();
    const budget = abortSignals.scope([controller.signal],9000);
    const url = '/api/discover?unfinished=1&tab='+tab+(cursor?'&before='+encodeURIComponent(cursor):'');
    void fetch(url,{cache:'no-store',signal:budget.signal})
      .then(async response=>{
        if(!response.ok) throw Error();
        const data=await response.json() as DiscoverPage<T>;
        if(!Array.isArray(data.items)||(data.next!==null&&typeof data.next!=='string'))throw Error();
        if(!controller.signal.aborted) setState(previous=>{
          const existing = cursor ? previous.items : [];
          const ids = new Set(existing.map(identify));
          return {items:[...existing,...data.items.filter(item=>!ids.has(identify(item)))],next:data.next,loading:false,failed:false,loaded:true};
        });
      },()=>{throw Error();})
      .catch(()=>{if(!controller.signal.aborted)setState(previous=>({...previous,loading:false,failed:true}));})
      .finally(budget.dispose);
    return ()=>{controller.abort();budget.dispose();};
  },[enabled,tab,cursor,reload,identify]);
  const start = () => setState(previous=>({...previous,loading:true,failed:false}));
  return {...state,retry:()=>{start();setReload(previous=>previous+1);},loadMore:()=>{start();setCursor(state.next);}};
}

const mealId = (meal: DiscoverMeal) => meal.id;
const personId = (person: DiscoverPerson) => person.handle;

export default function Discover({initialTab,signedIn,awaitingSession=false}:{initialTab:Tab;signedIn:boolean;awaitingSession?:boolean}) {
  const t=useTranslations('discover');
  const social=useTranslations('social');
  const tm=useTranslations('map');
  const [tab,setTab]=useState<Tab>(initialTab);
  const [view,setView]=useState<'list'|'map'>('list');
  const [join,setJoin]=useState(false);
  const {followRequests,failure,follow}=useDiscoverFollow();
  const desktop=useDesktop();
  const meals=useDiscoverPage('meals',!awaitingSession&&(desktop||tab==='meals'),mealId);
  const people=useDiscoverPage('people',!awaitingSession&&(desktop||tab==='people'),personId);
  const openJoin=useCallback(()=>setJoin(true),[]);
  const onFollow=(handle:string)=>{if(signedIn)void follow(handle);else openJoin();};
  return <main className="mx-auto w-full desktop:max-w-[1280px]">
    <header className="flex h-14 items-center justify-between px-5">
      <h1 className="text-[24px] font-semibold tracking-[-.3px]">{t('title')}</h1>
      <button type="button" onClick={()=>setView(value=>value==='list'?'map':'list')} className="min-h-tap rounded-field border border-line bg-white px-3 text-[14px] font-semibold">{view==='list'?tm('mapButton'):tm('listButton')}</button>
    </header>
    <div className="px-5">
      {signedIn ? <Link href="/search?focus=1" className="flex h-12 items-center gap-2.5 rounded-field border border-line bg-white px-3.5 text-[15px] text-muted">
        <Icon name="search" size={20}/>{t('search')}
      </Link> : <button type="button" onClick={openJoin} className="flex h-12 w-full items-center gap-2.5 rounded-field border border-line bg-white px-3.5 text-[15px] text-muted">
        <Icon name="search" size={20}/>{t('search')}
      </button>}
    </div>
    {view==='map'?<DiscoverMap signedIn={signedIn}/>:<>
    <nav aria-label={t('title')} className="mx-5 mb-1 mt-3 flex gap-0.5 rounded-[13px] bg-card p-[3px] desktop:hidden">
      {(['meals','people'] as const).map(value=><button key={value} type="button"
        onClick={()=>setTab(value)} aria-pressed={tab===value}
        className={'h-9 flex-1 rounded-[10px] text-[14px] font-semibold '+(tab===value?'bg-white shadow-sm':'text-muted')}>
        {social(value)}
      </button>)}
    </nav>
    <div className="desktop:mt-4 desktop:grid desktop:grid-cols-[minmax(0,2fr)_minmax(250px,1fr)]">
      <div className={tab==='meals'?'':'hidden desktop:block'}>
        <DiscoverSection state={meals} tab="meals">
          <div className="grid gap-x-5 px-5 desktop:grid-cols-2">
            {meals.items.map(meal=><DiscoverCard key={meal.id} meal={meal}
              followState={meal.follow_state} followRequest={followRequests.get(meal.handle)} signedIn={signedIn} onJoin={openJoin} onFollow={onFollow}/>)}
          </div>
          {!signedIn&&meals.items.length>0&&<p className="px-5 py-2 text-[13px] text-muted">{t('signInToFollow')}</p>}
        </DiscoverSection>
      </div>
      <div className={tab==='people'?'desktop:border-l desktop:border-hairline':'hidden desktop:block desktop:border-l desktop:border-hairline'}>
        <DiscoverSection state={people} tab="people">
          {people.items.map(person=><PersonRow key={person.handle} person={person}
            followState={person.follow_state} followRequest={followRequests.get(person.handle)} signedIn={signedIn} onFollow={onFollow}/>)}
        </DiscoverSection>
      </div>
    </div>
    </>}
    {failure>0&&<UndoToast key={failure} text={social('followFailed')} ms={6000} placement="social" role="alert"/>}
    <Sheet open={join} label={social('joinToFollow')} onClose={()=>setJoin(false)} modal>
      <h2 className="text-sheet-head">{social('joinToFollow')}</h2>
      <p className="text-detail text-muted">{t('signInToFollow')}</p>
      <Link className="flex min-h-tap items-center justify-center rounded-field bg-text font-semibold text-surface" href={withSharedReturn('/sign-up','/discover')}>{t('join')}</Link>
      <Link className="flex min-h-tap items-center justify-center font-semibold" href={withSharedReturn('/sign-in','/discover')}>{social('signIn')}</Link>
    </Sheet>
  </main>;
}

function DiscoverSection<T>({state,tab,children}:{state:PageState<T>&{retry:()=>void;loadMore:()=>void};tab:Tab;children:ReactNode}) {
  const t=useTranslations('discover');
  const firstLoad=!state.loaded&&!state.failed;
  const empty=state.loaded&&!state.items.length&&!state.next&&!state.failed;
  const intro=t(tab==='meals'?'mealsIntro':'peopleIntro');
  return <section aria-label={intro}>
    {state.items.length>0&&<p className="px-5 pb-2 pt-1.5 text-[13px] text-muted">{intro}</p>}
    {firstLoad&&<div role="status" className="space-y-4 px-5 pt-3" aria-busy="true">
      <span className="sr-only">{t('loading')}</span>
      {[1,2].map(i=><div key={i} className="motion-safe:animate-pulse">
        <div className="mb-3 h-10 w-2/5 rounded-field bg-card"/>
        <div className={(tab==='people'?'h-24':'aspect-[5/3]')+' rounded-field bg-card'}/>
      </div>)}
    </div>}
    {empty&&<div role="status" className="mx-auto max-w-[320px] px-5 pt-10 text-center">
      <h2 className="phrases text-[17px] font-semibold">{t(tab==='meals'?'emptyMeals':'emptyPeople')}</h2>
      <p className="phrases mt-2 text-[14px] leading-relaxed text-muted">{t('emptyBody')}</p>
    </div>}
    {children}
    {state.failed&&<div className="mx-auto flex max-w-[320px] flex-col items-center gap-4 px-5 py-10 text-center">
      <p role="alert" className="text-[14px] text-muted">{t('loadFailed')}</p>
      <button type="button" onClick={state.retry} className="h-11 rounded-field bg-text px-4 text-[14px] font-semibold text-surface">{t('tryAgain')}</button>
    </div>}
    {!state.failed&&state.next&&<div className="px-5 pb-4 pt-1">
      <button type="button" disabled={state.loading} onClick={state.loadMore}
        className="min-h-11 w-full rounded-field border border-line bg-white text-[14px] font-semibold disabled:opacity-50">
        {state.loading?t('loading'):t(tab==='meals'?'moreMeals':'morePeople')}
      </button>
    </div>}
  </section>;
}

function Follow({handle,state,example,signedIn,onFollow,followRequest}:{
  handle:string;state:FollowState;example?:boolean
}&FollowActions) {
  const t=useTranslations('social');
  const discover=useTranslations('discover');
  const relationship=followRequest==='pending'||followRequest==='accepted'?followRequest:state;
  const fixed=relationship==='pending'||relationship==='accepted';
  if(example)return <span className="rounded-chip bg-field px-2 py-1 text-xs text-muted">{discover('example')}</span>;
  return <div className="shrink-0 text-right">
    <ActionButton variant="plain" pending={followRequest==='sending'} disabled={fixed} done={fixed}
      aria-label={t(followNameKey(relationship,!signedIn),{handle})}
      doneLabel={t(relationship==='accepted'?'following':'requested')} onClick={()=>onFollow(handle)}
      busyLabel={t('loading')}
      className={'min-h-11 border px-5 text-[14px] font-semibold '+(fixed?'border-line bg-white':'border-transparent bg-text text-surface active:bg-[#3B3935]')}>
      {t(signedIn?'actions.request':'joinToFollow')}
    </ActionButton>
  </div>;
}

function DiscoverCard({meal:initial,followState,signedIn,onJoin,onFollow,followRequest}:{meal:DiscoverMeal;followState:FollowState;onJoin:()=>void}&FollowActions) {
  const locale=useLocale() as Locale;
  const nutrition=useTranslations('nutrition'),social=useTranslations('social');
  const {card:meal,element}=useSharedCard(initial,signedIn);
  const t=useTranslations('discover');
  return <article className="min-w-0 pb-4"><div ref={element}>
    <div className="flex min-h-[52px] items-center gap-2">
      <Link href={'/people/'+encodeURIComponent(meal.handle)} className="flex min-w-0 items-center gap-2">
        <Avatar handle={meal.handle} publicUrl={meal.avatar_url} sizePx={32}/>
        <span className="truncate text-[14px] font-semibold" data-i18n-stored="handle">@{meal.handle}</span>
      </Link>
      <span className="shrink-0 text-[12px] text-muted"><LocalTime value={meal.eaten_at}/></span>
      <div className="flex-1"/>
      <Follow handle={meal.handle} state={followState} example={meal.example} signedIn={signedIn} onFollow={onFollow} followRequest={followRequest}/>
    </div>
    <Link href={'/social/'+meal.id} aria-label={t('openMeal',{handle:meal.handle})} className="block aspect-[5/3] overflow-hidden rounded-field bg-card">
      {meal.photos[0]&&<img src={meal.photos[0].url} alt="" className="size-full object-cover" loading="lazy" decoding="async"/>}
    </Link>
    {!meal.example&&<MealReactions postId={meal.id} signedIn={signedIn} likes={meal.like_count} comments={meal.comment_count} liked={meal.liked_by_me} onJoin={onJoin}/>}
    <SharedNumbersBox numbers={numbersOf(meal)}><div className="flex items-baseline gap-1.5">
      <p data-discover-total className="min-w-0 truncate"><span className="text-[24px] font-light">{formatTotalEnergy(sumNutrition(meal.items),nutrition,locale)}</span> <span className="text-[13px] text-muted">kcal</span></p>
      {numbersOf(meal)==='updating'&&<span role="status" className="ml-auto shrink-0 whitespace-nowrap ps-2 text-[12px] text-muted">{social('numbersUpdating')}</span>}
    </div></SharedNumbersBox>
  </div></article>;
}

function PersonRow({person,followState,signedIn,onFollow,followRequest}:{person:DiscoverPerson;followState:FollowState}&FollowActions) {
  const t=useTranslations('discover');
  const href='/people/'+encodeURIComponent(person.handle);
  return <article className="border-b border-hairline px-5 pb-3.5 pt-2.5">
    <div className="flex min-h-14 items-center gap-3">
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={44}/>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold" data-i18n-stored="handle">@{person.handle}</span>
          <span className="block text-[13px] text-muted">{t('sharedMeals',{count:person.meal_count})}</span>
        </span>
      </Link>
      <Follow handle={person.handle} state={followState} example={person.example} signedIn={signedIn} onFollow={onFollow} followRequest={followRequest}/>
    </div>
    {!!person.photos.length&&<Link href={href} aria-label={t('viewPerson',{handle:person.handle})} className="grid grid-cols-3 gap-1.5 pt-1.5">
      {person.photos.map(url=><img key={url} src={url} alt="" loading="lazy" decoding="async"
        className="aspect-[5/4] w-full rounded-[10px] bg-card object-cover"/>)}
    </Link>}
  </article>;
}
