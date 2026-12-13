import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {abortSignals} from '@/lib/cancellation';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/admin/owner';
export default function Admin(){return <Suspense fallback={null}><AdminEntry/></Suspense>;}
async function AdminEntry(){await connection();const scope=abortSignals.scope([],8000);try{await requireOwner(scope.signal);await requireAdminPageOpen();scope.signal.throwIfAborted();return redirect('/admin/people');}finally{scope.abort();scope.dispose();}}
