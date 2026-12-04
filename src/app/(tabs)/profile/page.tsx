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
import ProfileAvatarControl from "@/components/ProfileAvatarControl";
import { getProfileGrid } from "@/lib/posts/grid";
import { createClient } from "@/lib/supabase/server";

export default async function ProfilePage({searchParams}:{searchParams:Promise<{post?:string}>}) {
  const t=await getTranslations("profile");
  const {post}=await searchParams;
  await connection();
  const supabase = await createClient();
  const verified = await verifiedUserId();
  const user = verified ? {id: verified} : (await supabase.auth.getUser()).data.user;
  if (!user) redirect("/welcome");
  const [{ data: profile, error }, posts] = await Promise.all([
    supabase.from("profiles").select("handle,avatar_media_id,show_social,default_visibility").eq("id", user.id).single(),
    getProfileGrid(supabase, user.id),
  ]);
  if (error) throw new Error(t("loadFailed"));
  // During configuration/rollout the optional preference column may not yet
  // exist. Keep the ordinary Profile usable; the setting endpoint reports a
  // failed save until its migration is present.
  const preference = openWeightsConfigured()
    ? await supabase.from("profiles").select("identify_provider").eq("id",user.id).maybeSingle()
    : {data:null};
  return (
    <DesktopWorkspace width={820} detail={post?<Suspense key={post} fallback={<PostOpenFrame id={post} desktopModal/>}><PostDetail id={post} desktopModal/></Suspense>:undefined}><main className="flex flex-1 flex-col desktop:pt-4">
      <header className="flex h-top-safe shrink-0 items-center justify-between gap-3 px-screen-x desktop:h-[88px] desktop:gap-6 desktop:px-0">
        <ProfileAvatarControl userId={user.id} handle={profile.handle} initialMediaId={profile.avatar_media_id ?? null} />
        <div className="min-w-0 desktop:flex-1"><h1 className="truncate text-title desktop:text-[24px]"><span className="desktop:hidden">@</span>{profile.handle}</h1><div className="hidden desktop:mt-3 desktop:flex desktop:gap-2"><ConnectAgentRow userId={user.id} desktopButton/><SavedMealsButton/><SignOutButton desktopButton/></div></div>
        <div className="desktop:hidden"><SignOutButton /></div>
      </header>
      <div className="desktop:hidden"><ConnectAgentRow userId={user.id} /></div>
      <StrictIntlProvider locale={await getLocale()} timeZone={await getTimeZone()} messages={{language:(await getMessages()).language,support:(await getMessages()).support,postMenu:(await getMessages()).postMenu}}><LanguageSetting/><FreezeReport/></StrictIntlProvider>
      <Link href="/profile/social" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("socialPeople")}</Link>
      {profile.show_social&&<Link href="/social" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("socialMeals")}</Link>}
      <CameraModeSwitch/>
      {openWeightsConfigured()?<IdentifyProviderSwitch initial={preference.data?.identify_provider==='open'?'open':'meta'}/>:null}
      <Link href="/profile/about" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("about")}</Link>
      <Link href="/profile/deleted" className="flex min-h-tap items-center px-screen-x text-detail desktop:px-0">{t("recentlyDeleted")}</Link>
      <ProfileGrid posts={posts} />
    </main></DesktopWorkspace>
  );
}
