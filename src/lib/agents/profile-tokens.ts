import type { SupabaseClient } from '@supabase/supabase-js';
// Follow-up #1807: the profile agents list shows person keys only.
// Owner keys live on the admin Access page.
export async function listProfileAgentTokens(db: SupabaseClient, userId: string) {
  const { data, error } = await db
    .from('agent_tokens')
    .select('id,name,token_last4,created_at,last_used_at,revoked_at,mode,access_kind,expires_at')
    .eq('user_id', userId)
    .neq('access_kind', 'owner')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}
