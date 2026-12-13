import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {requireOwner} from '@/lib/admin/owner';
import {readConsoleAudit,consoleSearch} from '@/lib/admin/console';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {abortSignals} from '@/lib/cancellation';
import {ConsoleFrame,ConsolePages,consoleAuditTime} from '../console-presentation';
type Props={searchParams:Promise<{q?:string;page?:string}>};
export default function Audit(props:Props){return <Suspense fallback={null}><AuditContent {...props}/></Suspense>;}
async function AuditContent({searchParams}:Props){await connection();const scope=abortSignals.scope([],8000);try{const{user}=await requireOwner(scope.signal),query=await searchParams,search=consoleSearch(query.q),page=/^[1-9][0-9]{0,5}$/.test(query.page??'')?Math.min(Number(query.page),100000):1,zone=await getTimeZone(),data=await readConsoleAudit(search,page,scope.signal,await requireAdminPageOpen()),now=new Date();return <ConsoleFrame actor={user.email??user.id} section="audit"><h1 className="text-title">{copy.audit}</h1><p>{copy.auditPageNote}</p><form action="/admin/audit"><input name="q" defaultValue={search} maxLength={120} placeholder={copy.auditSearch} aria-label={copy.auditSearch} className="min-h-tap w-full rounded-xl border border-hairline bg-surface px-4"/></form><div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.time,copy.admin,copy.lookedAt,copy.what].map(label=><th key={label} className="border-b border-hairline p-3">{label}</th>)}</tr></thead><tbody>{data.entries.map(e=><tr key={e.id}><td className="whitespace-nowrap border-b border-hairline p-3"><time dateTime={e.at}>{consoleAuditTime(e.at,zone,now)}</time></td><td className="border-b border-hairline p-3">{e.admin??copy.notRecorded}</td><td className="border-b border-hairline p-3">{e.person_handle?'@'+e.person_handle:copy.notRecorded}</td><td className="border-b border-hairline p-3">{e.surface==='person'?copy.personLook:copy.feedLook}</td></tr>)}</tbody></table></div><ConsolePages page={page} total={data.total} href={p=>'/admin/audit?'+new URLSearchParams({q:search,page:String(p)})}/></ConsoleFrame>;}finally{scope.abort();scope.dispose();}}
