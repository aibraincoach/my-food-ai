import {Suspense} from 'react';
import {connection} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import Discover from '@/components/social/Discover';

export default function DiscoverPage() {
  return <Suspense fallback={<Discover initialTab="meals" signedIn={false} awaitingSession/>}>
    <DiscoverContent/>
  </Suspense>;
}

async function DiscoverContent() {
  await connection();
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  return <Discover initialTab="meals" signedIn={Boolean(user && !user.is_anonymous)}/>;
}
