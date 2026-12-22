import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {abortSignals} from '@/lib/cancellation';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {requireOwner} from '@/lib/admin/owner';
import {peoplePage} from '@/lib/admin/people';
import {consoleFilter,consoleSearch,consoleHref,consoleFilters,readConsolePeople} from '@/lib/admin/console';
import {loadReportsNavState} from '@/lib/admin/reports-nav';
import {ConsoleFrame,ConsolePages,ConsoleTime} from '../console-presentation';
type Params=Promise<{page?:string;filter?:string;q?:string}>;
export default function People({searchParams}:{searchParams:Params}){return <Suspense fallback={null}><PeopleContent searchParams={searchParams}/></Suspense>;}
async function PeopleContent({searchParams}:{searchParams:Params}){
 await connection();const scope=abortSignals.scope([],8000);try{const{user}=await requireOwner(scope.signal),params=await searchParams,page=peoplePage(params.page),filter=consoleFilter(params.filter),search=consoleSearch(params.q),zone=await getTimeZone(),nonce=await requireAdminPageOpen(),reportsNav=await loadReportsNavState(scope.signal),result=await readConsolePeople(filter,search,page,zone,scope.signal,nonce);
 const labels={joined:copy.joinedToday,active:copy.activeNow,errors:copy.hitErrors,everyone:copy.everyone};
 return <ConsoleFrame actor={user.email??user.id} reportsNav={reportsNav}><div className="flex flex-wrap items-center justify-between gap-4"><h1 className="text-title">{copy.people}</h1><form action="/admin/people" className="min-w-0 max-w-full"><input type="hidden" name="filter" value={filter}/><input name="q" defaultValue={search} maxLength={120} aria-label={copy.search} placeholder={copy.search} className="min-h-tap w-80 max-w-full rounded-2xl border border-line bg-white px-4"/></form></div><nav className="flex flex-wrap gap-2" aria-label={copy.filters}>{consoleFilters.map(key=><Link prefetch={false} key={key} href={consoleHref(key,search)} aria-current={key===filter?'page':undefined} className={`inline-flex min-h-tap items-center rounded-full px-4 ${key===filter?'bg-text text-surface':'bg-card'}`}>{labels[key]} {result.counts[key]}</Link>)}</nav><div className="min-w-0 w-full max-w-full overflow-x-auto"><table className="w-full text-left text-detail"><thead><tr>{[copy.person,copy.joined,copy.lastActive,copy.meals,copy.errors,copy.open].map(label=><th key={label} className="border-b border-hairline py-4 pr-4 font-normal text-muted" scope="col">{label}</th>)}</tr></thead><tbody>{result.people.map(p=><tr key={p.id} className="border-b border-hairline"><th scope="row" className="py-4 pr-4 font-medium">{p.handle?'@'+p.handle:p.email??p.id}</th><td className="py-4 pr-4"><ConsoleTime value={p.created_at} zone={zone}/></td><td className="py-4 pr-4"><ConsoleTime value={p.last_active} zone={zone}/></td><td>{p.meals}</td><td>{p.errors}</td><td><Link prefetch={false} href={`/admin/people/${p.id}`} className="inline-flex min-h-tap items-center underline">{copy.open}<span className="sr-only"> {p.handle??p.email??p.id}</span></Link></td></tr>)}</tbody></table></div><ConsolePages page={page} total={result.total} href={n=>consoleHref(filter,search,n)}/></ConsoleFrame>;
}finally{scope.abort();scope.dispose();}
}
