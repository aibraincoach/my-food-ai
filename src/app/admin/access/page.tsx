import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {getLocale,getTimeZone} from 'next-intl/server';
import {requireOwner} from '@/lib/admin/owner';
import {readConsoleAccess,readOwnerAgentConnections} from '@/lib/admin/console';
import {consoleCopy as copy,sectionCopyForLocale} from '@/lib/admin/console-copy';

import {abortSignals} from '@/lib/cancellation';
import {ConsoleFrame,ConsoleDate} from '../console-presentation';
import OwnerAgentConnections from './OwnerAgentConnections';
export default function Access(){return <Suspense fallback={null}><AccessContent/></Suspense>;}
async function AccessContent(){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const actor=await requireOwner(scope.signal),zone=await getTimeZone(),locale=await getLocale(),people=await readConsoleAccess(scope.signal,await requireAdminPageOpen());
  // Round 79 / #1807: only the actual owner sees the Agent connections section.
  const ownerConnections=actor.role==='owner'?await readOwnerAgentConnections(actor.user.id,scope.signal):null;
  // Follow-up: the section speaks the viewer's language; the rest of the console stays English (Round 27).
  const sectionCopy=sectionCopyForLocale(locale);
  return <ConsoleFrame actor={actor.user.email??actor.user.id} section="access">
   <h1 className="text-title">{copy.access}</h1><p>{copy.accessNote}</p>
   <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.person,copy.role,copy.since,copy.note].map(label=><th key={label} className="border-b border-hairline p-3">{label}</th>)}</tr></thead><tbody>{people.map(p=><tr key={p.id}><td className="border-b border-hairline p-3">{p.display_name??(p.handle?'@'+p.handle:p.id)}</td><td className="border-b border-hairline p-3">{p.role==='owner'?copy.owner:copy.adminRole}</td><td className="border-b border-hairline p-3">{p.since?<ConsoleDate value={p.since} zone={zone}/>:copy.empty}</td><td className="border-b border-hairline p-3">{p.added_by_owner?copy.addedByOwner:copy.empty}</td></tr>)}</tbody></table></div>
   {ownerConnections&&<OwnerAgentConnections connections={ownerConnections} asOf={new Date().toISOString()} zone={zone} locale={locale} copy={{...copy,...sectionCopy}}/>}
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}
