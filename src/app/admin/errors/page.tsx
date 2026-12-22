import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {abortSignals} from '@/lib/cancellation';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {requireOwner} from '@/lib/admin/owner';
import {peoplePage} from '@/lib/admin/people';
import {readConsoleErrors} from '@/lib/admin/console';
import {loadReportsNavState} from '@/lib/admin/reports-nav';
import {ConsoleFrame,ConsolePages,ConsoleTime} from '../console-presentation';
export default function Errors({searchParams}:{searchParams:Promise<{page?:string}>}){return <Suspense fallback={null}><ErrorsContent searchParams={searchParams}/></Suspense>;}
async function ErrorsContent({searchParams}:{searchParams:Promise<{page?:string}>}){await connection();const scope=abortSignals.scope([],8000);try{const{user}=await requireOwner(scope.signal),page=peoplePage((await searchParams).page),zone=await getTimeZone(),nonce=await requireAdminPageOpen(),reportsNav=await loadReportsNavState(scope.signal),result=await readConsoleErrors(page,scope.signal,nonce);return <ConsoleFrame actor={user.email??user.id} section="errors" reportsNav={reportsNav}><h1 className="text-title">{copy.errors}</h1><p>{copy.last24}</p><div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.time,copy.person,copy.where,copy.error,copy.count].map(label=><th key={label} scope="col" className="border-b border-hairline py-4 pr-4 font-normal text-muted">{label}</th>)}</tr></thead><tbody>{result.errors.map(e=><tr key={e.id+e.area} className="border-b border-hairline"><td className="py-4 pr-4"><ConsoleTime value={e.at} zone={zone}/></td><td><Link prefetch={false} className="inline-flex min-h-tap items-center underline" href={`/admin/people/${e.user_id}`}>{e.handle?'@'+e.handle:e.user_id}</Link></td><td>{e.area==='upload'?copy.photoUpload:copy.mealAnalysis}</td><td>{e.code==='upload'?copy.photoFailure:e.code}</td><td>{e.count}</td></tr>)}</tbody></table></div><ConsolePages page={page} total={result.total} href={n=>`/admin/errors?page=${n}`}/></ConsoleFrame>;}finally{scope.abort();scope.dispose();}}
