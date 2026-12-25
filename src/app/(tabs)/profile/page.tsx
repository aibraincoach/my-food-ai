import MealStatistics from '@/components/social/MealStatistics';
import NotificationBell from '@/components/social/NotificationBell';
import SocialSettings from '@/components/social/SocialSettings';
import FreezeReport from '@/components/support/FreezeReport';
import LanguageSetting from '@/components/i18n/LanguageSetting';
import StrictIntlProvider from '@/components/i18n/StrictIntlProvider';
import {getLocale, getMessages, getTimeZone, getTranslations} from 'next-intl/server';
import {Suspense} from 'react';
import PostOpenFrame from '@/components/PostOpenFrame';
import Link from "next/link";
import SavedMealsButton from "@/components/SavedMealsButton";
import { verifiedUserId } from "@/lib/auth/verified-user";
import {openWeightsConfigured} from "@/lib/meta/open-weights";
import IdentifyProviderSwitch from "./IdentifyProviderSwitch";
import CameraModeSwitch from "./CameraModeSwitch";
import DesktopWorkspace from "@/components/DesktopWorkspace";
import PostDetail from "@/components/PostDetail";
import ConnectAgentRow from '@/components/ConnectAgentRow';
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { ProfileGrid } from "@/components/ProfileGrid";
import { SignOutButton } from "@/components/SignOutButton";
import ProfileIdentity from "@/components/ProfileIdentity";
import { getProfileGrid,getProfileGridCount } from "@/lib/posts/grid";
import { createClient } from "@/lib/supabase/server";

export default async function ProfilePage({searchParams}:{searchParams:Promise<{post?:string}>}) {
  const t=await getTranslations("profile");
  const {post}=await searchParams;
  await connection();
  const supabase = await createClient();
  const verified = await verifiedUserId();
  const user = verified ? {id: verified} : (await supabase.auth.getUser()).data.user;
  if (!user) redirect("/welcome");
  const [{ data: profile, error }, posts,mealCount,claims] = await Promise.all([
    supabase.from("profiles").select("handle,display_name,avatar_media_id,default_visibility").eq("id", user.id).single(),
    getProfileGrid(supabase, user.id),
    getProfileGridCount(supabase,user.id),
    supabase.auth.getClaims(),
  ]);
  if (error) throw new Error(t("loadFailed"));
  const [countResult,connections,joined]=await Promise.all([profile.handle?supabase.rpc('social_counts',{p_handle:profile.handle}):Promise.resolve({data:[{meals:0,followers:0,following:0}],error:null}),supabase.rpc('social_connections'),supabase.rpc('joined_uid')]);
  if(countResult.error||connections.error)throw Error(t('loadFailed'));
  const counts=countResult.data?.[0];if(!counts)throw Error(t('loadFailed'));
  const ts=await getTranslations('social'),ta=await getTranslations('auth');
  // Guests see their handle as text; the handle route refuses them anyway.
  // An unreadable claim fails closed: text, not a field (Perplexity, 525712c8).
  const guest=Boolean(claims.error)||claims.data?.claims?.is_anonymous===true;const waiting=(connections.data??[]).filter((r:{direction:string;status:string})=>r.direction==='incoming'&&r.status==='pending').map((r:{handle:string})=>r.handle);
  // During configuration/rollout the optional preference column may not yet
  // exist. Keep the ordinary Profile usable; the setting endpoint reports a
  // failed save until its migration is present.
  const preference = openWeightsConfigured()
    ? await supabase.from("profiles").select("identify_provider").eq("id",user.id).maybeSingle()
    : {data:null};
  // #1810: the grouping switches, optional until migration 0183 is applied.
  const groupSettings = await supabase.from("profiles").select("group_suggestions_enabled,group_notify").eq("id",user.id).maybeSingle();
  return (
    <DesktopWorkspace width={820} detail={post?<Suspense key={post} fallback={<PostOpenFrame id={post} desktopModal/>}><PostDetail id={post} desktopModal/></Suspense>:undefined}><main className="flex flex-1 flex-col desktop:pt-4">
      <ProfileIdentity key={user.id} userId={user.id} handle={profile.handle} handleHelp={ta('handleHelp')} guest={guest} initialName={profile.display_name??null} initialMediaId={profile.avatar_media_id??null}>
      <div className="flex px-screen-x py-3">{(['meals','followers','following']as const).map(key=>{const value=key==='meals'?counts.meals:counts[key];const content=<><span className="text-[17px] font-semibold">{value}</span><span className="text-[12px] text-muted">{ts(key)}</span></>;return key==='meals'||!profile.handle?<div key={key} className="flex flex-1 flex-col items-center">{content}</div>:<Link key={key} href={'/people/'+encodeURIComponent(profile.handle)+'/'+key} className="flex flex-1 flex-col items-center">{content}</Link>;})}</div>
      </ProfileIdentity>
      {joined.data===user.id&&<MealStatistics/>}
      <ProfileGrid initialPage={posts} />
      <section id="profile-settings" aria-label={ts('settings')} className="scroll-mt-4"><div className="flex justify-end px-screen-x"><NotificationBell viewer={String(claims.data?.claims?.sub??'')} waiting={waiting}/></div>
      <SocialSettings defaultVisibility={profile.default_visibility} mealCount={mealCount} groupSettings={groupSettings.data?{suggestions:groupSettings.data.group_suggestions_enabled===true,notify:groupSettings.data.group_notify===true}:null}/>
      <div className="hidden gap-2 px-screen-x py-3 desktop:flex"><ConnectAgentRow userId={user.id} desktopButton/><SavedMealsButton/><SignOutButton desktopButton/></div>
      <div className="desktop:hidden"><ConnectAgentRow userId={user.id} /></div>
      <StrictIntlProvider locale={await getLocale()} timeZone={await getTimeZone()} messages={{language:(await getMessages()).language,support:(await getMessages()).support,postMenu:(await getMessages()).postMenu}}><LanguageSetting/><FreezeReport/></StrictIntlProvider>
      <CameraModeSwitch/>
      {openWeightsConfigured()?<IdentifyProviderSwitch initial={preference.data?.identify_provider==='open'?'open':'meta'}/>:null}
      <Link href="/how-it-works" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("about")}</Link>
      <Link href="/about" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("aboutUs")}</Link>
      <Link href="/contact" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("contact")}</Link>
      <Link href="/profile/deleted" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("recentlyDeleted")}</Link>
      <div className="px-screen-x desktop:hidden"><SignOutButton/></div></section>
    </main></DesktopWorkspace>
  );
}
