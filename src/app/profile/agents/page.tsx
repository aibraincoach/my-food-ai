import {getTranslations} from 'next-intl/server';
import { Suspense } from 'react';
import AgentList,{type AgentListToken} from './AgentList';
import {listProfileAgentTokens} from '@/lib/agents/profile-tokens';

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
  // Follow-up: owner keys live on the Access page; the profile list shows person keys only.
  let tokens:AgentListToken[]=[];
  try{tokens=await listProfileAgentTokens(db,ownerId as string);}catch{throw new Error(t('loadFailed'));}
  return <AgentList tokens={tokens} asOf={new Date().toISOString()}/>;
}
