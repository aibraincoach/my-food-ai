import {recordServedMeals} from '@/lib/social/meal-statistics';
import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {withSharedReturn} from '@/lib/auth/shared-return';
import LegalLinks from '@/components/legal/LegalLinks';
import {cache,Suspense} from 'react';
import type {Metadata} from 'next';
import {headers} from 'next/headers';
import {connection} from 'next/server';
import {notFound} from 'next/navigation';
import {getLocale,getTranslations} from 'next-intl/server';
import {readLinkMeal,type LinkMeal} from '@/lib/sharing/link-read';
import {shareSecretHash,validShareSecret} from '@/lib/sharing/capability';
import {APP_NAME,publicAppUrl} from '@/lib/brand';
import {mealShareTitle} from '@/lib/sharing/share';
import {ResultsCard} from '@/components/ResultsCard';
import {hasNumbers} from '@/lib/social/shared-numbers';
import {PhotoPlace,WaitingBar} from '@/components/social/SharedNumbers';
import {cardDataFromRow} from '@/lib/pipeline/card-data';
import type {Locale} from '@/i18n/locales';
// Name redaction may intentionally empty both caption and food names.
const mealTitle=(meal:LinkMeal)=>mealShareTitle(meal.caption,meal.items.map(item=>item.name));
const mealForRender=cache(async(secret:string)=>{
 if(!validShareSecret(secret)||(await headers()).get('x-mfa-link-checked')!==await shareSecretHash(secret))return null;
 // Middleware already counted this HTTP request and established its real404.
 const read=await readLinkMeal(new Request(publicAppUrl('/s/'+secret)),secret,undefined,false);
 if(read.status===503)throw new Error('Shared meal unavailable');return read.status===200?read.meal:null;
});
export async function generateMetadata({params}:{params:Promise<{secret:string}>}):Promise<Metadata>{
 const {secret}=await params,meal=await mealForRender(secret);if(!meal)return {title:APP_NAME,openGraph:null,twitter:null,robots:{index:false,follow:false},alternates:{canonical:null}};
 const title=mealTitle(meal),description=meal.items.map(item=>item.name.trim()).filter(Boolean).join(', ')||APP_NAME,image=publicAppUrl('/s/'+secret+'/og.jpg');
 return {title,robots:{index:false,follow:false},alternates:{canonical:null},openGraph:{title,description,url:publicAppUrl('/'),images:meal.photos.length?[{url:image}]:[]},twitter:{card:'summary_large_image',title,description,images:meal.photos.length?[image]:[]}};
}
export default function LinkMealPage({params}:{params:Promise<{secret:string}>}){return <Suspense fallback={null}><LinkMealLoaded params={params}/></Suspense>;}
async function LinkMealLoaded({params}:{params:Promise<{secret:string}>}){
 await connection();const {secret}=await params,meal=await mealForRender(secret);if(!meal)notFound();
 const scope=abortSignals.scope([],8000);let joined=false,viewerId:string|null=null;
 try{
  const viewer=await (await createClient(scope.signal)).auth.getUser();
  if(viewer.error&&viewer.error.name!=='AuthSessionMissingError')throw new Error('Shared viewer unavailable');
  viewerId=viewer.data.user?.id??null;
  joined=Boolean(viewer.data.user&&viewer.data.user.is_anonymous!==true);
 }finally{scope.dispose();}
 recordServedMeals([meal.id],viewerId,'link-view');
 const locale=await getLocale() as Locale,t=await getTranslations('card'),tn=await getTranslations('nutrition'),social=await getTranslations('social');
 const card=cardDataFromRow({items:meal.items,eaten_at:meal.eaten_at},locale,{t,tn});
 return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface desktop:max-w-[640px]">
 <header className="flex min-h-top-safe items-center px-inset pt-4 text-title">{APP_NAME}</header>
 {meal.show_name&&meal.handle&&<div className="flex min-h-[52px] items-center gap-3 px-inset">{meal.avatar_url&&<img src={meal.avatar_url} alt="" width={32} height={32} className="rounded-circle"/>}<a href={'/people/'+encodeURIComponent(meal.handle)} style={{color:'inherit',textDecoration:'none',font:'inherit'}} className="focus-visible:outline-2 focus-visible:outline-offset-2">{social('sharedMealByHandle',{handle:meal.handle})}</a></div>}
 <h1 className="px-inset py-3 text-title">{mealTitle(meal)}</h1>
 {meal.photos.map((photo,index)=><img key={index} src={'/s/'+secret+'/photo/'+index} alt="" width={photo.width??1200} height={photo.height??900} className="h-auto w-full"/>)}
 {meal.waitsForPhoto&&<PhotoPlace label={social('photoComing')}/>}
 {hasNumbers(meal)?<ResultsCard data={card} locale={locale} t={t} tn={tn} size={390}/>:meal.numbers==='coming'&&<div role="status" className="flex flex-col gap-1.5 px-inset py-3"><p className="text-detail text-muted">{social('numbersComing')}</p><WaitingBar/></div>}
 {meal.numbers==='updating'&&<p className="px-inset py-1 text-label text-muted">{social('numbersUpdating')}</p>}
 {!joined&&<div className="p-screen-x"><a href={withSharedReturn('/sign-up','/s/'+secret)} className="flex min-h-tap items-center justify-center rounded-field bg-text px-6 font-semibold text-surface">{social('joinToFollow')}</a></div>}
 <footer><LegalLinks/></footer>
 </main>;
}
