import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import PublicFrontPage from '@/components/social/PublicFrontPage';
type Props={searchParams:Promise<{error?:string}>};
export default function WelcomePage(props:Props){return <Suspense fallback={null}><WelcomeContent {...props}/></Suspense>;}
async function WelcomeContent({searchParams}:Props){const{error}=await searchParams;if(error!==undefined)redirect('/sign-in?error='+encodeURIComponent(error));return <PublicFrontPage/>;}
