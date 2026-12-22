import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminPageContent} from '@/lib/admin/page-content';
import {loadReportsNavState} from '@/lib/admin/reports-nav';
import {adminUuid} from '@/lib/admin/content-projection';
import {abortSignals} from '@/lib/cancellation';
import {ConsoleFrame,ConsoleTime,auditNote} from '../../console-presentation';
import {AdminMealRows} from './rows';
type Props={params:Promise<{id:string}>;searchParams:Promise<{tab?:string;before?:string}>};
export default function Person(props:Props){return <Suspense fallback={null}><PersonContent {...props}/></Suspense>;}
async function PersonContent({params,searchParams}:Props){
 await connection();const scope=abortSignals.scope([],8000);try{const{user}=await requireOwner(scope.signal),{id}=await params;if(!adminUuid(id))notFound();const query=await searchParams,activity=query.tab==='activity',zone=await getTimeZone(),reportsNav=await loadReportsNavState(scope.signal);
  const content=await readAdminPageContent('person',id,query.before??null,scope.signal);if(!('person'in content)||!content.person)notFound();
  const facts=content.facts,person=content.person;if(!facts)notFound();
  return <ConsoleFrame actor={user.email??user.id} reportsNav={reportsNav}><Link prefetch={false} href="/admin/people" className="inline-flex min-h-tap items-center text-meta underline">{copy.people}</Link><div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_300px]"><section className="min-w-0"><h1 className="text-title">{person.handle?'@'+person.handle:person.display_name??id}</h1>{person.email&&<p className="text-muted">{person.email}</p>}<nav className="my-5 flex gap-5 border-b border-hairline"><Link prefetch={false} href={`/admin/people/${id}`} aria-current={!activity?'page':undefined} className={`inline-flex min-h-tap items-center ${!activity?'border-b-2 border-text font-semibold':''}`}>{copy.meals}</Link><Link prefetch={false} href={`/admin/people/${id}?tab=activity`} aria-current={activity?'page':undefined} className={`inline-flex min-h-tap items-center ${activity?'border-b-2 border-text font-semibold':''}`}>{copy.activity}</Link></nav>{activity?<ol>{facts.timeline.map(e=><li key={e.kind+e.id} className="border-b border-hairline py-4"><p className="text-meta text-muted"><ConsoleTime value={e.at} zone={zone}/></p><p>{e.kind==='joined'?copy.joined:e.kind==='signin'?copy.signedIn:`${copy.requestedFollow} ${e.handle?'@'+e.handle:''}`}</p></li>)}</ol>:<><AdminMealRows posts={content.posts} metrics={facts.meals} zone={zone}/>{content.nextCursor&&<Link prefetch={false} href={`/admin/people/${id}?before=${encodeURIComponent(content.nextCursor)}`} className="inline-flex min-h-tap items-center underline">{copy.more}</Link>}</>}</section><aside className="space-y-4"><dl>{[[copy.comments,facts.comments],[copy.followers,facts.followers],[copy.following,facts.following]].map(([label,value])=><div key={label} className="flex justify-between border-b border-hairline py-3"><dt>{label}</dt><dd className="font-semibold">{value}</dd></div>)}</dl><p className="rounded-2xl bg-card p-4 text-detail">{auditNote}</p><Link prefetch={false} href={`/admin/people/${id}/feed`} className="flex min-h-tap items-center justify-center rounded-2xl bg-text px-4 py-3 text-surface">{copy.seeFeed}</Link></aside></div></ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}
