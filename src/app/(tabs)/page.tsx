import PasswordSavedToast from '@/components/PasswordSavedToast';
import {recordServedMeals} from '@/lib/social/meal-statistics';
import LiveNutritionCard from '@/components/LiveNutritionCard';
import type {FeedPost} from '@/lib/posts/feed';
import LegalLinks from '@/components/legal/LegalLinks';
import {abortSignals} from '@/lib/cancellation';
import {APP_NAME} from '@/lib/brand';
import {BrandMark} from '@/components/BrandMark';
import FeedTabs from '@/components/social/FeedTabs';
import SocialFeed from '@/components/social/SocialFeed';
import DiscoverContinuation from '@/components/social/DiscoverContinuation';
import {readDiscoverMeals} from '@/lib/social/discover';
import NotificationBell from '@/components/social/NotificationBell';
import {readFollowNews,readSocialCardPage} from '@/lib/social/read';
import {socialHandle} from '@/lib/social/visibility';
import HomeFollowRequest from '@/components/social/HomeFollowRequest';
import {cardMedia} from '@/lib/posts/card-media';
import {getTranslations} from 'next-intl/server';
import type { TodayView } from "@/lib/posts/today-view";
import { verifiedUserId } from "@/lib/auth/verified-user";
import {FirstPhoto} from '@/components/Carousel';
import CleanFreshMarker from "@/components/CleanFreshMarker";
import DesktopToday from '@/components/DesktopToday';
import DesktopWorkspace from '@/components/DesktopWorkspace';
import DesktopHomeFrame from '@/components/DesktopHomeFrame';
import PostDetail from '@/components/PostDetail';
import PostOpenFrame from '@/components/PostOpenFrame';
import SavedMealsButton from '@/components/SavedMealsButton';
import { connection } from "next/server";
import { cache, Suspense } from "react";
import Link from "next/link";
import {getFeed} from "@/lib/posts/feed";
import NeedsInputStrip from "@/components/NeedsInputStrip";
import Feed, {CachedFeedFallback} from "@/components/Feed";
import DayHeader from "@/components/DayHeader";
import DayRings from "@/components/DayRings";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { dateInZone, getDayTotals, getEarliestPostDate, getLoggedDates, shiftDay, validZone } from "@/lib/posts/days";
import { readToday } from "@/lib/posts/home-today";

// React's server cache is request-scoped: all Home streams share one Auth
// check and one cancellable owner client, never another visitor's session.
const homeReader = cache(async () => {
  const db=await createClient(abortSignals.timeout(8000));
  const verified = await verifiedUserId();
  if (!verified) console.info("auth verify page /");
  const user = verified ? {id: verified} : (await db.auth.getUser()).data.user;
  return {db,user};
});

const homeZone = cache(async () => {
  const cookie = (await cookies()).get("time-zone")?.value;
  if (cookie) return { zone: validZone(cookie), known: true };
  const edge = (await headers()).get("x-vercel-ip-timezone");
  return { zone: validZone(edge), known: Boolean(edge) };
});

async function homeDeadline<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([read, new Promise<T>((_, reject) => {timer = setTimeout(() => reject(new Error('Home read timed out.')), 8000);})]); }
  finally { if (timer) clearTimeout(timer); }
}

// Today's meals are read once per request (readToday) and shared: the desktop
// Today column shows the view and today's day circle shows the total.
const homeTodayRead = cache(async () => {
  const { db, user } = await homeReader();
  if (!user) return null;
  const { zone } = await homeZone();
  return readToday(db, user.id, zone);
});

// Both streams await the same request-scoped totals promise. Today's total comes
// from homeTodayRead; only the five days before today are read here. Failed
// optional totals remain unavailable and are not cached across visitors or navigations.
const homeDayTotals = cache(async () => {
  const { zone } = await homeZone();
  const today = dateInZone(new Date(), zone);
  const {db, user} = await homeReader();
  if (!user) return [];
  const started = Date.now();
  try {
    const [earlier, current] = await homeDeadline(Promise.all([
      getDayTotals(db, user.id, zone, Array.from({length: 5}, (_, index) => shiftDay(today, -index - 1))),
      homeTodayRead().catch(() => null),
    ]));
    if (current) return [...earlier, current.total];
    // Today's shared read failed: today's circle reads its own total, as it did before the shared read.
    return [...earlier, ...await homeDeadline(getDayTotals(db, user.id, zone, [today]))];
  } finally { console.info(`feed read day-totals ${Date.now() - started}`); }
});

async function HomeDays() {
  await connection();
  const { zone, known } = await homeZone();
  const today = dateInZone(new Date(), zone);
  let days: {date: string}[] = [];
  let totals: import("@/lib/posts/days").FeedDayTotal[] = [];
  let ownerId: string | null = null;
  let earliest: string | null = null;
  let unavailable=false;
  try {
    [days, totals, ownerId, earliest] = await homeDeadline((async () => {
      const {db:supabase,user} = await homeReader();
      const [logged,readTotals,first] = user ? await Promise.all([
        getLoggedDates(supabase, user.id, zone, shiftDay(today, -29), today),
        homeDayTotals(),
        getEarliestPostDate(supabase, user.id, zone).catch(() => null),
      ]) : [[], [], null] as [{date: string}[], import('@/lib/posts/days').FeedDayTotal[], string | null];
      return [logged,readTotals,user?.id??null,first] as [{date:string}[],import('@/lib/posts/days').FeedDayTotal[],string|null,string|null];
    })());
  } catch { unavailable=true; }
  if(unavailable){const t=await getTranslations('feed');return <p role="status" data-day-summaries-unavailable className="px-screen-x text-detail text-muted">{t('daySummariesFailed')}</p>;}
  return <DayRings ownerId={ownerId} days={days} totals={totals} today={today} zone={zone} zoneKnown={known} earliest={earliest} />;
}

// Share one first-page read between the feed, day summaries and Today.
const homeSeed=cache(async()=>{
 const {db,user}=await homeReader();if(!user)return undefined;
 const {zone}=await homeZone();
 const page=await getFeed(db,user.id,null,zone,6,{knownDays:Array.from({length:5},(_,i)=>shiftDay(dateInZone(new Date(),zone),-i))});
 return {page,userId:user.id,zone};
});

async function HomeFirstPhoto() {
  await connection();
  let first: FeedPost | null = null;
  let zone = "UTC";
  try {
    const seed = await homeDeadline(homeSeed());
    if (seed) {
      zone = seed.zone;
      const photoPost = seed.page.posts.find((row) => cardMedia(row,row.drink??null)==='photo');
      const post = photoPost ?? seed.page.posts[0];
      if (post) first = {...post,photoUrl:photoPost?photoPost.photoUrl:null};
    }
  } catch { /* The normal feed boundary and cache remain available. */ }
  if(!first)return null;
  const [t,tp]=await Promise.all([getTranslations('feed'),getTranslations('post')]);
  return <div data-fast-feed-seed className="relative pb-card-gap">
    <DayHeader day={dateInZone(first.eaten_at,zone)} zone={zone} empty={false}/><div className="pt-sheet-top">
    <div className="flex h-[52px] items-center gap-[10px] px-inset" aria-hidden="true"><span className="size-8 rounded-circle bg-card"/><span className="h-3 w-24 rounded-field bg-card"/></div>
    {first.photoUrl?<Link href={`/posts/${first.id}`} aria-label={t('openMealDetails')} className="block aspect-square">
      <FirstPhoto url={first.photoUrl} alt={first.caption||tp('mealPhoto')} />
    </Link>:<Link href={`/posts/${first.id}`} aria-label={t('openMealDetails')} className="block aspect-square"><LiveNutritionCard items={first.items} eatenAt={first.eaten_at} post={first} drink={first.drink}/></Link>}
    <div className="px-inset py-sheet-top">{first.caption?<p className="text-body">{first.caption}</p>:null}<p className="text-detail text-muted" role="status">{t('loadingMealDetails')}</p></div></div>
  </div>;
}

async function HomeFeed(){
 await connection();let initialPage:Awaited<ReturnType<typeof getFeed>>|undefined;let initialUserId:string|undefined;let initialZone='UTC';
 try{const [seed,days]=await homeDeadline(Promise.all([homeSeed(),homeDayTotals().catch(()=>[])]));if(seed){initialPage={...seed.page,days:[...days,...seed.page.days]};initialUserId=seed.userId;initialZone=seed.zone;}}catch{/* The client can retry while the shell stays visible. */}
 return <div data-server-feed-ready={initialPage?true:undefined}><Feed key={initialUserId??'anonymous'} initialPage={initialPage} initialUserId={initialUserId} initialZone={initialZone}/></div>;
}
async function HomeToday(){
 await connection();
 const { zone, known } = await homeZone();
 let initial: TodayView | undefined;
 try {
  const today = await homeDeadline(homeTodayRead());
  if (today) initial = today.view;
 } catch { /* Preserve the client fallback. */ }
 return <DesktopToday zone={known ? zone : undefined} initial={initial} placeholder={!initial} />;
}

const homeConnections=cache(async()=>{
 const {db}=await homeReader();
 return Promise.resolve().then(()=>db.rpc('social_connections')).catch(()=>null);
});
// #2018: the newest follow request, on either Home feed. The larger read runs only when someone waits.
async function HomeRequest({searchParams}:{searchParams:Promise<{asked?:string|string[];for?:string|string[]}>}){
 await connection();const{db,user}=await homeReader();if(!user)return null;
 const result=await homeConnections(),waits=(result?.data??[]).some((row:{direction:string;status:string})=>row.direction==='incoming'&&row.status==='pending');
 const {asked,for:person}=await searchParams,handle=typeof asked==='string'&&person===user.id?socialHandle(asked):null;
 // Asked only after a tap on a notification, and answered only when the withdrawal is certain.
 const waiting=handle&&(result?.data??[]).some((row:{direction:string;handle:string})=>row.direction==='incoming'&&row.handle===handle);
 const [news,withdrawn]=await Promise.all([waits?readFollowNews(db).catch(()=>null):null,
  handle&&!waiting?Promise.resolve(db.rpc('withdrawn_follow_request',{p_handle:handle})).then(({data})=>typeof data==='string'?data:null,()=>null):null]);
 // Always the same element: an answered card stays on screen after the refresh that empties this list.
 return <HomeFollowRequest key={user.id} viewer={user.id} asked={handle} withdrawn={withdrawn} requests={(news??[]).filter(row=>row.kind==='asked')}/>;
}
async function HomeBell(){
 await connection();const{user}=await homeReader();if(!user)return null;
 const result=await homeConnections();
 if(!result||result.error){const t=await getTranslations('social');return <Link href="/notifications" role="status" className="min-h-tap max-w-[160px] text-meta text-muted">{t('loadFailed')}</Link>;}
 return <NotificationBell viewer={user.id} waiting={(result.data??[]).filter((r:{direction:string;status:string})=>r.direction==='incoming'&&r.status==='pending').map((r:{handle:string})=>r.handle)}/>;
}
// The choice and Following body share this one request-scoped projection.
const homeFollowingRead=cache(async()=>{
 const{db,user}=await homeReader();if(!user)return {cards:[],next:null};
 return readSocialCardPage(db);
});
async function HomeFollowing(){
 await connection();const {db,user}=await homeReader();
 const [page,joined]=await Promise.all([homeFollowingRead(),user?Promise.resolve(db.rpc('joined_uid')).then(r=>!r.error&&r.data===user.id,()=>false):false]);
 const cards=page.cards,next=page.next;
 let continuation;
 const served=[...cards];
 if(joined){
  const [connections,recommendations]=await Promise.all([
   homeConnections(),
   next===null?readDiscoverMeals(db,null,true).catch(()=>null):undefined,
  ]);
  served.push(...(recommendations?.items??[]));
  const caughtUp=!connections||connections.error?null:(connections.data??[]).some((row:{direction:string;status:string})=>row.direction==='outgoing'&&row.status==='accepted');
  continuation=<DiscoverContinuation initial={recommendations===null?null:recommendations?.items} next={recommendations?.next??null} caughtUp={caughtUp}/>;
 }
 if(served.length)recordServedMeals(served.map(meal=>meal.id),user?.id??null);
 return <SocialFeed showReactions key={JSON.stringify(cards)} initial={cards} next={next} continuation={continuation}/>;
}
async function HomeDefaultFeed(){
 await connection();let page;
 try{page=await homeFollowingRead();}catch{return homeFeedView(true);}
 return homeFeedView(page.cards.length===0);
}
function FeedChoicePending(){return <div aria-busy data-feed-choice-pending className="px-screen-x pb-3 pt-1"><div className="h-[42px] rounded-[13px] bg-card"/></div>;}
export default async function Home({searchParams}:{searchParams:Promise<{post?:string;view?:string;asked?:string|string[];for?:string|string[]}>}) {
  const {post,view}=await searchParams;
  return <DesktopWorkspace width={844} detail={post?<Suspense key={post} fallback={<PostOpenFrame id={post} desktopModal/>}><PostDetail id={post} desktopModal/></Suspense>:undefined}><DesktopHomeFrame today={<Suspense fallback={<DesktopToday placeholder/>}><HomeToday/></Suspense>}><CleanFreshMarker />
    <header className="desktop:hidden sticky top-0 z-20 flex h-top-safe items-center bg-surface pl-screen-x pr-3"><div className="flex flex-1 items-center gap-2.5"><BrandMark size={28}/><h1 className="text-[16px] font-semibold tracking-[-0.2px]">{APP_NAME}</h1></div><Suspense fallback={null}><HomeBell/></Suspense></header>
    <Suspense fallback={null}><HomeRequest searchParams={searchParams}/></Suspense>
    {view==='mine'||view==='following'?homeFeedView(view==='mine'):<Suspense fallback={<FeedChoicePending/>}><HomeDefaultFeed/></Suspense>}
    <footer><Suspense fallback={null}><LegalLinks/></Suspense></footer>
    <PasswordSavedToast/>
  </DesktopHomeFrame></DesktopWorkspace>;
}
function homeFeedView(mine:boolean){return <>
    <FeedTabs view={mine?'mine':'following'}/>
    {!mine?<div data-home-feed><Suspense fallback={null}><HomeFollowing/></Suspense></div>:<>
    <NeedsInputStrip />
    <Suspense fallback={<DayRings pending days={[]} totals={[]} today="1970-01-01" zone="UTC" zoneKnown={false}/>}><HomeDays /></Suspense>
    <div data-home-feed>
      <style>{HOME_FEED_STYLES}</style>
      <div data-cached-feed><CachedFeedFallback /></div>
      <Suspense fallback={null}><HomeFirstPhoto /></Suspense>
      <Suspense fallback={null}><HomeFeed /></Suspense>
    </div>
  </>}</>;
}

const HOME_FEED_STYLES = `[data-home-feed]:has([data-server-feed-ready], [data-feed-client-ready]) > [data-cached-feed] { display: none; }
[data-home-feed]:has([data-server-feed-ready], [data-feed-client-ready], [data-cached-feed-ready], [data-feed-error]) [data-fast-feed-seed] { display: none; }
[data-home-feed]:has([data-fast-feed-seed]) > [data-cached-feed]:not(:has([data-cached-feed-ready])) { display: none; }`;
