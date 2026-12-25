import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {authError,withAuthError} from '@/lib/auth/error-codes';
import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import PublicFrontPage from '@/components/social/PublicFrontPage';
type Props={searchParams:Promise<{error?:unknown;returnTo?:string}>};
export default function WelcomePage(props:Props){return <Suspense fallback={null}><WelcomeContent {...props}/></Suspense>;}
async function WelcomeContent({searchParams}:Props){const{error:failed,returnTo}=await searchParams;const error=authError(failed);if(error)redirect(withSharedReturn(withAuthError('/sign-in',error),returnTo));return <PublicFrontPage returnTo={sharedReturnTo(returnTo)}/>;}
