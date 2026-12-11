import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import PublicFrontPage from '@/components/social/PublicFrontPage';
type Props={searchParams:Promise<{error?:string;returnTo?:string}>};
export default function WelcomePage(props:Props){return <Suspense fallback={null}><WelcomeContent {...props}/></Suspense>;}
async function WelcomeContent({searchParams}:Props){const{error,returnTo}=await searchParams;if(error!==undefined)redirect(withSharedReturn('/sign-in?error='+encodeURIComponent(error),returnTo));return <PublicFrontPage returnTo={sharedReturnTo(returnTo)}/>;}
