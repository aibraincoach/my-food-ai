import {Suspense} from 'react';
import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/admin/owner';
export default function Admin(){return <Suspense fallback={null}><AdminEntry/></Suspense>;}
async function AdminEntry(){await connection();await requireOwner();redirect('/admin/people');}
