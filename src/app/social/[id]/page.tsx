import {recordServedMeals} from '@/lib/social/meal-statistics';
import MealReplies from '@/components/social/MealReplies';
import MealReactions from '@/components/social/MealReactions';
import ExampleMeal from '@/components/social/ExampleMeal';
import {withSharedReturn} from '@/lib/auth/shared-return';
import LegalLinks from '@/components/legal/LegalLinks';
import {abortSignals} from '@/lib/cancellation';
import {cache,Suspense} from 'react';
import {connection} from 'next/server';
import {notFound} from 'next/navigation';
import type {Metadata} from 'next';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {readSocialCards,type SharedCard} from '@/lib/social/read';
import {readPublicMeals} from '@/lib/social/public-read';
import {socialCardPost} from '@/lib/social/card';
import {publicAppUrl,APP_NAME} from '@/lib/brand';
import PostCard from '@/components/PostCard';
import LiveNutritionCard from '@/components/LiveNutritionCard';
import CaptureMessages from '@/components/i18n/CaptureMessages';
import TabsLayout from '@/app/(tabs)/layout';

// Per-render only. Metadata and HTML share a current read, never a content cache.
const publicMeal=cache(async(id:string)=>{
 // Metadata renders separately from SharedMealLoaded: establish request-time first.
 await connection();
 if(!isUuid(id))return null;
 const db=await createClient(abortSignals.timeout(8000));
 return (await readPublicMeals(db,[id]))[0]??null;
});
function title(card:SharedCard){return card.caption.trim()||card.items.map(item=>item.name).join(', ')||APP_NAME;}
export async function generateMetadata({params}:{params:Promise<{id:string}>}):Promise<Metadata>{
 const {id}=await params,card=await publicMeal(id);
 if(!card)return {title:APP_NAME,openGraph:null,twitter:null,robots:{index:false,follow:false}};
 const name=title(card),url=publicAppUrl('/m/'+card.share_code),photo=card.photos[0]?.url.replace(/_1080\.webp$/,'_1200.webp');
 return {title:name,robots:{index:false,follow:false},alternates:{canonical:url},openGraph:{type:'article',title:name,description:card.items.map(item=>item.name).join(', ')||APP_NAME,url,...(photo?{images:[{url:publicAppUrl(photo)}]}:{images:[]})},twitter:{card:'summary_large_image',title:name,...(photo?{images:[publicAppUrl(photo)]}:{images:[]})}};
}
export default function SharedMealPage({params}:{params:Promise<{id:string}>}){
 return <Suspense fallback={null}><SharedMealLoaded params={params}/></Suspense>;
}
async function SharedMealLoaded({params}:{params:Promise<{id:string}>}){
 await connection();const {id}=await params;if(!isUuid(id))notFound();
 const db=await createClient(abortSignals.timeout(8000)),{data:{user},error:viewerError}=await db.auth.getUser();
 const currentPublic=await publicMeal(id);
 const social=user&&!currentPublic?(await readSocialCards(db,{postId:id,limit:1}))[0]:null;
 // A hidden/uncredited official example must never fall back to an ordinary public card.
 const card=currentPublic??(social?.visibility!=='everyone'?social:null);if(!card)notFound();
 const viewerId=viewerError&&viewerError.name!=='AuthSessionMissingError'?undefined:user?.id??null;
 recordServedMeals([card.id],viewerId);
 const joined=Boolean(user&&!user.is_anonymous);
 return user?<TabsLayout><SharedMealContent card={card} signedIn joined={joined}/></TabsLayout>:<CaptureMessages><div className="mx-auto min-h-dvh w-full max-w-phone bg-surface desktop:max-w-[640px]"><SharedMealContent card={card} signedIn={false} joined={false}/></div></CaptureMessages>;
}
async function SharedMealContent({card,signedIn,joined}:{card:SharedCard;signedIn:boolean;joined:boolean}){
 const t=await getTranslations('social');
 if(card.example){const errors=await getTranslations('errors');return <ExampleMeal card={card} getStarted={errors('getStarted')} signedIn={signedIn}/>;}
 return <main className="flex flex-col"><header className="flex min-h-top-safe items-center gap-4 px-screen-x"><Link href="/" className="flex min-h-tap items-center underline">{t('feedTitle')}</Link><h1 className="text-title">{title(card)}</h1></header><PostCard post={socialCardPost(card)} showDate publicReadOnly={!signedIn}/>
 <div className="px-screen-x"><MealReactions postId={card.id} owner={card.follow_state==='self'} signedIn={joined} likes={card.like_count} comments={card.comment_count} liked={card.liked_by_me}/></div>
 <MealReplies postId={card.id} signedIn={joined}/>
 {!signedIn&&<><LiveNutritionCard items={card.items} eatenAt={card.eaten_at}/><div className="flex flex-col gap-3 p-screen-x"><Link href={withSharedReturn('/sign-up','/social/'+card.id)} className="flex min-h-tap items-center justify-center rounded-field bg-text px-6 font-semibold text-surface">{t('joinToFollow')}</Link><Link href={withSharedReturn('/sign-in','/social/'+card.id)} className="min-h-tap text-center underline">{t('signIn')}</Link></div></>}<footer><LegalLinks/></footer></main>;
}
