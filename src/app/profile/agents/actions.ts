'use server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createToken, revokeToken, AgentError, type AgentAccessKind, type AgentMode } from '@/lib/agents/tokens';
import { isUuid } from '@/lib/posts/items';
import { capUser } from '@/lib/limits/user-cap';
export async function createTokenAction(name: string,mode:AgentMode='read_write',kind:AgentAccessKind='token') {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user || user.is_anonymous !== false) return { message_code: "route_ac6a88b19530" };
  if (kind !== 'token' && kind !== 'link') return { message_code: "agentModeInvalid" };
  if (await capUser(user.id, 'agent_connection')) return { message_code: 'route_e4b3b1ea79cb' };
  try { const result = await createToken(user.id, name,undefined,mode,kind); revalidatePath('/profile'); return result; }
  catch (error) { return { message_code: error instanceof AgentError ? error.message_code : "route_e9844fc0e758" }; }
}
export async function revokeTokenAction(id: string) {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user || user.is_anonymous !== false) return { message_code: "route_ac6a88b19530" };
  if (!isUuid(id)) return { message_code: "route_4441b4b45947" };
  try { await revokeToken(db, id); revalidatePath('/profile'); revalidatePath('/profile/agents'); return { ok: true }; }
  catch (error) { return { message_code: error instanceof AgentError ? error.message_code : "route_55b90e3fb6ef" }; }
}
