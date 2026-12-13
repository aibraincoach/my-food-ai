import {getTranslations} from 'next-intl/server';
import { Suspense } from 'react';
import AgentList from './AgentList';

export default function AgentsPage() {
  return <Suspense fallback={null}><AgentsPageContent /></Suspense>;
}

async function AgentsPageContent() {
  const { connection } = await import('next/server');
  const { redirect } = await import('next/navigation');
  const { createClient } = await import('@/lib/supabase/server');
  const t=await getTranslations('agents');
  await connection(); const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  const ownerId = user?.id;
  if (!ownerId) redirect('/welcome');
  const {data:tokens,error}=await db.from('agent_tokens').select('id,name,token_last4,created_at,last_used_at,revoked_at,mode,access_kind,expires_at').eq('user_id',ownerId).order('created_at',{ascending:false});
  if(error)throw new Error(t('loadFailed'));
  return <AgentList tokens={tokens??[]} asOf={new Date().toISOString()}/>;
}
