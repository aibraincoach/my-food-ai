import {getTranslations} from "next-intl/server";
import {Suspense} from 'react';
import PostOpenFrame from '@/components/PostOpenFrame';
import SearchBox from "@/components/SearchBox";
import DesktopWorkspace from "@/components/DesktopWorkspace";
import PostDetail from "@/components/PostDetail";
import {createClient} from '@/lib/supabase/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
import SearchTabs from '@/components/social/SearchTabs';
import PeopleSearch from '@/components/social/PeopleSearch';
import type {SocialConnection} from '@/components/social/SocialSettings';
export default async function SearchPage({searchParams}:{searchParams:Promise<{post?:string;tab?:string;q?:string|string[]}>}){
 const t=await getTranslations('search'),{post,tab,q}=await searchParams,query=typeof q==='string'?q:undefined;let body;
 if(tab==='people'){const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');const [profile,connections]=await Promise.all([db.from('profiles').select('handle').eq('id',user.id).single(),db.rpc('social_connections')]);if(profile.error||connections.error)throw Error(t('failed'));body=<PeopleSearch initialQuery={query} ownHandle={profile.data.handle} connections={connections.data as SocialConnection[]}/>;}
 else body=<SearchBox initialQuery={query?.slice(0,200)}/>;
 return <DesktopWorkspace width={720} detail={post?<Suspense key={post} fallback={<PostOpenFrame id={post} desktopModal/>}><PostDetail id={post} desktopModal/></Suspense>:undefined}><main data-discover-search><header className="flex min-h-top-safe items-center gap-2 px-screen-x">
  <Link href="/discover" aria-label={t('backToDiscover')} className="flex size-tap items-center justify-center"><Icon name="back"/></Link>
  <h1 className="text-[22px] font-semibold tracking-[-0.4px]">{t('title')}</h1>
 </header><SearchTabs tab={tab==='people'?'people':'meals'} query={query}/>{body}</main></DesktopWorkspace>;
}
