import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {notFound} from 'next/navigation';
import {getTimeZone} from 'next-intl/server';
import {readAdminPageContent} from '@/lib/admin/page-content';
import {requireOwner} from '@/lib/admin/owner';
import {adminUuid} from '@/lib/admin/content-projection';
import {abortSignals} from '@/lib/cancellation';
import {ConsoleFrame} from '../../../console-presentation';
import {loadReportsNavState} from '@/lib/admin/reports-nav';
import {AdminMealRows} from '../rows';
type Props={params:Promise<{id:string}>;searchParams:Promise<{before?:string}>};
export default function Feed(props:Props){return <Suspense fallback={null}><FeedContent {...props}/></Suspense>;}
async function FeedContent({params,searchParams}:Props){await connection();const scope=abortSignals.scope([],8000);try{const{user}=await requireOwner(scope.signal),{id}=await params;if(!adminUuid(id))notFound();const zone=await getTimeZone(),reportsNav=await loadReportsNavState(scope.signal);const content=await readAdminPageContent('feed',id,(await searchParams).before??null,scope.signal);if(!('person'in content)||!content.person)notFound();scope.signal.throwIfAborted();return <ConsoleFrame actor={user.email??user.id} reportsNav={reportsNav}><Link prefetch={false} href={`/admin/people/${id}`} className="inline-flex min-h-tap items-center underline">{copy.people} › {content.person.handle?'@'+content.person.handle:id}</Link><h1 className="text-title">{copy.feedTitle}</h1><p className="rounded-2xl bg-card p-4">{copy.feedNotice}</p><AdminMealRows posts={content.posts} zone={zone}/>{content.nextCursor&&<Link prefetch={false} href={`/admin/people/${id}/feed?before=${encodeURIComponent(content.nextCursor)}`} className="inline-flex min-h-tap items-center underline">{copy.more}</Link>}</ConsoleFrame>;}finally{scope.abort();scope.dispose();}}
